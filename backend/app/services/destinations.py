import re
import unicodedata
from dataclasses import dataclass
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


async def search_destinations(
    query: str,
    locality: str,
    *,
    http: httpx.AsyncClient,
    supabase: Any | None = None,
) -> DestinationSearchResult:
    if supabase is not None:
        try:
            places_result = _execute(
                supabase.rpc(
                    "search_places",
                    {
                        "search_text": query,
                        "min_score": 0.50,
                        "result_limit": 8,
                    },
                )
            )
        except Exception as exc:
            # Supabase Python/PostgREST raises APIError from execute(); successful
            # response objects expose .data and do not have an .error attribute.
            api_error(
                "destination",
                "supabase_place_search_failed",
                error_type=type(exc).__name__,
            )
            raise ApiError(
                500,
                "Supabase place search failed. Check the Supabase connection and "
                "that the unified places schema and robust search SQL have been applied.",
            ) from exc

        selected = _rank_matches(places_result.data or [])
        if selected:
            local_results = [
                Destination(
                    id=str(item["id"]),
                    name=str(item["name"]),
                    latitude=float(item["latitude"]),
                    longitude=float(item["longitude"]),
                    source="bolchaal",
                    category=item.get("category"),
                    address=item.get("description"),
                )
                for item in selected
            ]
            return DestinationSearchResult(results=local_results, source="bolchaal")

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
