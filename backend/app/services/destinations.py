import asyncio
import re
import unicodedata
import math
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

import httpx

from ..errors import ApiError, supabase_auth_error, SUPABASE_AUTH_MESSAGE
from ..logging import api_error, perf_span
from ..models import Destination
from ..settings import Settings, get_settings


COMMAND_PATTERN = re.compile(
    r"\b(?:can you|could you|please|show me|find me|take me to|take us to|"
    r"navigate me to|navigate to|directions to|route to|how do i get to|"
    r"i need directions to|get me to|i want to go to|find|search for|go to)\b",
    re.IGNORECASE,
)
# Accept common speech-to-text spellings: "bus stop", "busstop", and "bustop".
BUS_STOP_PATTERN = re.compile(r"\bbus[\s-]*(?:s?top|stand|station)\b", re.IGNORECASE)
SHRI_PATTERN = re.compile(r"\b(?:shri|shree)\b", re.IGNORECASE)
FILLER_PATTERN = re.compile(r"\b(?:the|a|an)\b", re.IGNORECASE)

MIN_MATCH_SCORE = 0.62
AUTO_SELECT_SCORE = 0.84
AUTO_SELECT_MARGIN = 0.12
MAX_AMBIGUOUS_RESULTS = 3

# User-facing generic place types mapped to the normalized OSM categories stored
# in the imported landmarks catalog.  Exact terms are category searches; a
# longer phrase such as "Phoenix mall" remains a destination-name search.
CATEGORY_TERMS = {
    "mall": "mall", "malls": "mall", "shopping mall": "mall",
    "museum": "museum", "museums": "museum", "meuseum": "museum",
    "temple": "temple", "temples": "temple",
    "hospital": "hospital", "hospitals": "hospital",
    "clinic": "clinic", "clinics": "clinic",
    "school": "school", "schools": "school",
    "park": "park", "parks": "park",
    "restaurant": "restaurant", "restaurants": "restaurant",
    "cafe": "cafe", "cafes": "cafe", "coffee shop": "cafe",
    "bank": "bank", "banks": "bank",
    "pharmacy": "pharmacy", "pharmacies": "pharmacy", "medical store": "pharmacy",
    "supermarket": "supermarket", "supermarkets": "supermarket",
    "hotel": "hotel", "hotels": "hotel",
    "bus stop": "bus_stop", "busstop": "bus_stop", "bus stops": "bus_stop",
    "fuel station": "fuel", "petrol pump": "fuel", "gas station": "fuel",
    "petrol bunk": "fuel", "fuel pump": "fuel",
    "medical shop": "pharmacy", "chemist": "pharmacy", "drugstore": "pharmacy",
    "shopping centre": "mall", "shopping center": "mall",
    "apartment": "apartments", "apartments": "apartments",
    "apartment complex": "apartments", "residential complex": "apartments",
    "mandir": "temple", "traffic signal": "traffic_signals",
    "traffic signals": "traffic_signals",
    "बस स्टॉप": "bus_stop", "बस स्टैंड": "bus_stop", "ಬಸ್ ನಿಲ್ದಾಣ": "bus_stop",
    "मंदिर": "temple", "ದೇವಸ್ಥಾನ": "temple",
    "अस्पताल": "hospital", "ಆಸ್ಪತ್ರೆ": "hospital",
    "पेट्रोल पंप": "fuel", "ಪೆಟ್ರೋಲ್ ಬಂಕ್": "fuel",
}


@dataclass(frozen=True)
class DestinationSearchResult:
    results: list[Destination]
    source: str
    scores: tuple[float | None, ...] = ()
    match_types: tuple[str, ...] = ()


LANDMARK_FIELDS = (
    "osm_id,osm_type,name,aliases,category,latitude,longitude,source,osm_tags"
)


def _place_description(row: dict[str, Any]) -> tuple[str | None, str | None]:
    tags = row.get("osm_tags") if isinstance(row.get("osm_tags"), dict) else {}
    locality = next((str(tags[key]) for key in (
        "addr:neighbourhood", "addr:suburb", "addr:place", "addr:city",
        "neighbourhood", "suburb",
    ) if tags.get(key)), None)
    address = next((str(tags[key]) for key in (
        "addr:full", "addr:street", "addr:road",
    ) if tags.get(key)), None)
    return locality, address


def normalize_destination_query(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).lower()
    normalized = re.sub(r"""[.,!?;:()\[\]{}"'’]""", " ", normalized)
    normalized = COMMAND_PATTERN.sub(" ", normalized)
    # Speech recognition may omit the verb from commands like "take me to".
    # Remove those leftover leading command words before querying place tokens.
    normalized = re.sub(r"^\s*(?:me\s+to|to)\s+", "", normalized)
    normalized = SHRI_PATTERN.sub("sri", normalized)
    normalized = BUS_STOP_PATTERN.sub("busstop", normalized)
    normalized = FILLER_PATTERN.sub(" ", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


def _rank_matches(
    rows: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    """Drop weak matches and avoid silently selecting ambiguous destinations."""
    candidates = [
        row
        for row in (rows or [])
        if float(row.get("match_score", 0.0)) >= MIN_MATCH_SCORE
    ]
    candidates.sort(
        key=lambda row: float(row.get("match_score", 0.0)),
        reverse=True,
    )
    if not candidates:
        return []

    top_score = float(candidates[0].get("match_score", 0.0))
    if len(candidates) == 1:
        return candidates if top_score >= AUTO_SELECT_SCORE else []

    second_score = float(candidates[1].get("match_score", 0.0))
    if top_score >= AUTO_SELECT_SCORE and top_score - second_score >= AUTO_SELECT_MARGIN:
        return candidates[:1]

    close_candidates = [
        row
        for row in candidates
        if top_score - float(row.get("match_score", 0.0)) < AUTO_SELECT_MARGIN
    ]
    if len(close_candidates) >= 2:
        return close_candidates[:MAX_AMBIGUOUS_RESULTS]

    return candidates[:1] if top_score >= AUTO_SELECT_SCORE else []


def _execute(query: Any) -> Any:
    return query.execute()


def destination_category(query: str) -> str | None:
    """Return an OSM category only when the whole request is a generic type."""
    return CATEGORY_TERMS.get(normalize_destination_query(query))


def _distance(origin: tuple[float, float], row: dict[str, Any]) -> float:
    lat1, lon1 = map(math.radians, origin)
    lat2 = math.radians(float(row["latitude"]))
    lon2 = math.radians(float(row["longitude"]))
    value = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 12_742_000 * math.asin(math.sqrt(value))


def _text_score(query: str, candidate: str) -> float:
    normalized = normalize_destination_query(candidate)
    if not normalized:
        return 0.0
    if normalized == query:
        return 1.0
    query_tokens = query.split()
    candidate_tokens = normalized.split()
    if not query_tokens or not candidate_tokens:
        return 0.0
    # Speech recognition often splits one proper noun into multiple words
    # ("brookesd field" for "Brookfield"). Compare the compact forms before
    # applying token coverage, but require a strong whole-name resemblance so
    # short fragments such as "broke mall" are not silently auto-selected.
    compact_score = SequenceMatcher(
        None, "".join(query_tokens), "".join(candidate_tokens)
    ).ratio()
    if compact_score >= 0.86:
        return compact_score
    token_scores = [
        max(SequenceMatcher(None, token, other).ratio() for other in candidate_tokens)
        for token in query_tokens
    ]
    coverage = sum(score >= 0.72 for score in token_scores) / len(token_scores)
    if coverage < 0.8:
        return 0.0
    token_score = sum(token_scores) / len(token_scores)
    phrase_score = SequenceMatcher(None, query, normalized).ratio()
    return 0.75 * token_score + 0.15 * phrase_score + 0.10 * coverage


def _score_landmark(query: str, row: dict[str, Any]) -> dict[str, Any]:
    texts = [(str(row.get("name") or ""), "name")]
    texts.extend((str(alias), "alias") for alias in row.get("aliases") or [])
    best_text, source = max(texts, key=lambda item: _text_score(query, item[0]))
    score = _text_score(query, best_text)
    osm_type = str(row.get("osm_type") or "node")
    osm_id = str(row.get("osm_id") or "")
    return {
        **row,
        "id": f"{osm_type}:{osm_id}",
        "match_score": score,
        "match_type": f"{'exact' if score == 1.0 else 'fuzzy'}_{source}",
    }


def _deduplicate_landmarks(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    type_priority = {"node": 0, "way": 1, "relation": 2}
    unique_osm: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows:
        key = (str(row.get("osm_type")), str(row.get("osm_id")))
        unique_osm.setdefault(key, row)
    ordered = sorted(
        unique_osm.values(),
        key=lambda row: (
            type_priority.get(str(row.get("osm_type")), 3),
            str(row.get("osm_id")),
        ),
    )
    # Same-name branches, opposite-side stops and different categories must
    # remain distinct. Only collapse nearby cross-type OSM representations.
    unique_names: dict[tuple[str, str], list[dict[str, Any]]] = {}
    result = []
    for row in ordered:
        key = (normalize_destination_query(str(row.get("name") or "")),
               str(row.get("category") or ""))
        group = unique_names.setdefault(key, [])
        if any(
            other.get("osm_type") != row.get("osm_type")
            and _distance((float(other["latitude"]), float(other["longitude"])), row) <= 25
            for other in group
        ):
            continue
        group.append(row)
        result.append(row)
    return result


async def search_destinations(
    query: str,
    *,
    landmark_supabase: Any | None = None,
    origin: tuple[float, float] | None = None,
    excluded_ids: set[str] | None = None,
    settings: Settings | None = None,
    embedding_http: httpx.AsyncClient | None = None,
    locality: str = "",
    allow_external: bool = False,
) -> DestinationSearchResult:
    if landmark_supabase is None:
        raise ApiError(503, "API credentials for SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are missing. Please configure them and try again.")
    settings = settings or get_settings()
    proximity = re.fullmatch(r"(?:the )?(?:nearest|closest) (.+)", normalize_destination_query(query))
    category = destination_category(proximity[1] if proximity else query)
    nearest = bool(proximity and category)
    if nearest and origin is None:
        raise ApiError(400, "Current coordinates are required to find the nearest destination.")
    # Keep Indic combining characters intact; only interpolate safe tokens
    # into the PostgREST name filter.
    tokens = [token for token in re.split(r"[\s,.;:!?()\[\]{}]+", query)
              if token and all(ch.isalnum() or unicodedata.category(ch).startswith("M")
                               or ch in "-_" for ch in token)]
    if not tokens and not query.strip():
        return DestinationSearchResult(results=[], source="landmarks")
    async def lexical_search():
        with perf_span("destination.lexical_search", category_search=bool(category)):
            if nearest:
                rows = []
                while True:
                    page = await asyncio.to_thread(
                        _execute, landmark_supabase.table("landmarks").select(LANDMARK_FIELDS)
                        .eq("category", category).order("osm_type").order("osm_id")
                        .range(len(rows), len(rows) + 499)
                    )
                    if not page.data:
                        break
                    rows.extend(page.data)
                return rows
            if category:
                return await asyncio.to_thread(
                    _execute, landmark_supabase.table("landmarks")
                    .select(LANDMARK_FIELDS).eq("category", category).limit(500)
                )
            if not tokens:
                return None
            return await asyncio.to_thread(
                _execute, landmark_supabase.table("landmarks")
                .select(LANDMARK_FIELDS)
                .or_(",".join(f"name.ilike.%{token}%" for token in tokens))
                .limit(100)
            )

    async def alias_search():
        with perf_span("destination.alias_search", skipped=bool(category)):
            if category:
                return None
            return await asyncio.to_thread(
                _execute, landmark_supabase.table("landmarks")
                .select(LANDMARK_FIELDS).neq("aliases", "{}").limit(500)
            )

    async def vector_search():
        from .embeddings import semantic_candidates
        try:
            with perf_span("destination.semantic_retrieval"):
                return await semantic_candidates(
                    landmark_supabase, query, settings, excluded_ids or set(), http=embedding_http
                )
        except Exception as exc:
            # Semantic retrieval is optional; preserve the existing lexical fallback.
            api_error("destination", "semantic_search_fallback", error_type=type(exc).__name__)
            return []

    semantic = settings.semantic_search_enabled and not category
    if semantic:
        from .hybrid_search import rank_hybrid

    # Independent request builders, one shared HTTP connection pool. Build
    # each lexical/alias request on the event loop before its blocking execute.
    # gather preserves input order regardless of completion order.
    with perf_span("destination.parallel_retrieval", semantic=bool(semantic)):
        tasks = [lexical_search(), alias_search()]
        if semantic:
            tasks.append(vector_search())
        responses = await asyncio.gather(*tasks, return_exceptions=True)

    for response in responses:
        if isinstance(response, BaseException):
            if not isinstance(response, Exception):
                raise response
            api_error("destination", "landmark_search_failed", error_type=type(response).__name__)
            if supabase_auth_error(response):
                raise ApiError(502, SUPABASE_AUTH_MESSAGE) from response
            raise ApiError(500, "Landmark search failed.") from response

    name_response, alias_response = responses[:2]
    rows = name_response if nearest else list(name_response.data or []) if name_response else []
    if alias_response:
        rows.extend(alias_response.data or [])
    if semantic:
        rows.extend(responses[2])
    with perf_span("destination.merge_deduplicate", input_count=len(rows)):
        if excluded_ids:
            rows = [
                row for row in rows
                if f"{row.get('osm_type')}:{row.get('osm_id')}" not in excluded_ids
            ]
        # Preserve the vector score when the same OSM record is retrieved twice.
        merged: dict[tuple[str, str], dict[str, Any]] = {}
        for row in rows:
            key = (str(row.get("osm_type")), str(row.get("osm_id")))
            merged[key] = merged.get(key, {}) | row
        rows = _deduplicate_landmarks(list(merged.values()))
    with perf_span("destination.ranking", hybrid=settings.semantic_search_enabled and not category, candidate_count=len(rows)):
        if category:
            # A category is intentionally ambiguous. Never let fuzzy name length
            # silently turn "mall" into one particular mall.
            if origin:
                rows.sort(key=lambda row: (_distance(origin, row), str(row.get("name") or "")))
            else:
                rows.sort(key=lambda row: (str(row.get("name") or "").casefold(), str(row.get("osm_id") or "")))
            selected = [
                _score_landmark(query, row) | {"match_score": 1.0, "match_type": "nearest_category" if nearest else "category"}
                for row in rows[:1 if nearest else MAX_AMBIGUOUS_RESULTS]
            ]
        elif settings.semantic_search_enabled:
            selected = rank_hybrid(query, rows, origin, settings.embedding_min_similarity)
        else:
            selected = _rank_matches([_score_landmark(query, row) for row in rows])
    results = []
    for row in selected:
        locality, address = _place_description(row)
        results.append(Destination(
            id=str(row["id"]),
            name=str(row["name"]),
            latitude=float(row["latitude"]),
            longitude=float(row["longitude"]),
            source="bolchaal",
            category=row.get("category"),
            locality=locality,
            address=address,
        ))
    if allow_external and not results and not category and query.strip() and settings.nominatim_base_url:
        from .nominatim import search_nominatim
        external = await search_nominatim(
            query, locality=locality, settings=settings,
            excluded_ids=excluded_ids or set(),
        )
        if external:
            return DestinationSearchResult(
                results=external, source="openstreetmap",
                scores=(None,) * len(external),
                match_types=("external",) * len(external),
            )
    return DestinationSearchResult(
        results=results,
        source="landmarks",
        scores=tuple(float(row["match_score"]) for row in selected),
        match_types=tuple(str(row["match_type"]) for row in selected),
    )
