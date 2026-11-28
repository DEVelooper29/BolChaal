import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

import httpx

from ..errors import ApiError
from ..logging import api_error
from ..models import Destination
from ..settings import get_settings


COMMAND_PATTERN = re.compile(
    r"\b(?:can you|could you|please|show me|find me|take me to|take us to|"
    r"navigate me to|navigate to|directions to|route to|how do i get to|"
    r"i need directions to|get me to|i want to go to|find|search for|go to)\b",
    re.IGNORECASE,
)
BUS_STOP_PATTERN = re.compile(r"\bbus[\s-]+(?:stop|stand|station)\b", re.IGNORECASE)
SHRI_PATTERN = re.compile(r"\b(?:shri|shree)\b", re.IGNORECASE)
FILLER_PATTERN = re.compile(r"\b(?:the|a|an)\b", re.IGNORECASE)

MIN_MATCH_SCORE = 0.62
AUTO_SELECT_SCORE = 0.84
AUTO_SELECT_MARGIN = 0.12
MAX_AMBIGUOUS_RESULTS = 3


@dataclass(frozen=True)
class DestinationSearchResult:
    results: list[Destination]
    source: str


LANDMARK_FIELDS = (
    "osm_id,osm_type,name,aliases,category,latitude,longitude,source"
)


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
    unique_names: dict[str, dict[str, Any]] = {}
    for row in ordered:
        key = normalize_destination_query(str(row.get("name") or ""))
        unique_names.setdefault(key, row)
    return list(unique_names.values())


async def score_landmark_destinations(
    query: str,
    *,
    landmark_supabase: Any | None = None,
) -> list[dict[str, Any]]:
    if landmark_supabase is None:
        raise ApiError(503, "Landmark search is unavailable.")
    tokens = re.findall(r"[\w-]+", query, flags=re.UNICODE)
    if not tokens:
        return []
    try:
        name_response = _execute(
            landmark_supabase.table("landmarks")
            .select(LANDMARK_FIELDS)
            .or_(",".join(f"name.ilike.%{token}%" for token in tokens))
            .limit(100)
        )
        alias_response = _execute(
            landmark_supabase.table("landmarks")
            .select(LANDMARK_FIELDS)
            .neq("aliases", "{}")
            .limit(500)
        )
    except Exception as exc:
        api_error("destination", "landmark_search_failed", error_type=type(exc).__name__)
        raise ApiError(500, "Landmark search failed.") from exc

    rows = _deduplicate_landmarks(
        list(name_response.data or []) + list(alias_response.data or [])
    )
    return [_score_landmark(query, row) for row in rows]


async def search_destinations(
    query: str, *, landmark_supabase: Any | None = None,
) -> DestinationSearchResult:
    selected = _rank_matches(await score_landmark_destinations(query, landmark_supabase=landmark_supabase))
    results = [
        Destination(
            id=str(row["id"]),
            name=str(row["name"]),
            latitude=float(row["latitude"]),
            longitude=float(row["longitude"]),
            source="bolchaal",
            category=row.get("category"),
        )
        for row in selected
    ]
    return DestinationSearchResult(results=results, source="landmarks")


async def search_external_destinations(query: str, locality: str, *, http: httpx.AsyncClient) -> DestinationSearchResult:
    settings = get_settings()
    try:
        response = await http.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q": f"{query}, {locality}, India",
                "format": "jsonv2",
                "addressdetails": "1",
                "limit": "5",
                "countrycodes": "in",
            },
            headers={
                "User-Agent": settings.nominatim_user_agent,
                "Accept-Language": "en",
            },
            timeout=20.0,
        )
    except httpx.HTTPError as exc:
        raise ApiError(502, "External place search is temporarily unavailable.") from exc
    if not response.is_success:
        raise ApiError(502, "External place search is temporarily unavailable.")
    try:
        rows = response.json()
    except ValueError as exc:
        raise ApiError(502, "External place search returned an invalid response.") from exc
    if not isinstance(rows, list):
        raise ApiError(502, "External place search returned an invalid response.")

    results = [
        Destination(
            id=f"osm-{row['place_id']}",
            name=row.get("name") or str(row.get("display_name", "")).split(",")[0] or query,
            latitude=float(row["lat"]),
            longitude=float(row["lon"]),
            source="openstreetmap",
            category=row.get("type"),
            address=row.get("display_name"),
        )
        for row in rows
    ]
    return DestinationSearchResult(results=results, source="openstreetmap")
