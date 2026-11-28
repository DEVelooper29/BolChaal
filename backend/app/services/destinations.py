import re
import unicodedata
from dataclasses import dataclass
from typing import Any

import httpx

from ..errors import ApiError
from ..models import Destination
from ..settings import get_settings


COMMAND_PATTERN = re.compile(
    r"\b(?:can you|could you|please|show me|find me|take me to|take us to|"
    r"navigate me to|navigate to|directions to|route to|how do i get to|"
    r"i need directions to|get me to|i want to go to|find|search for|go to)\b",
    re.IGNORECASE,
)
RELATION_PATTERN = re.compile(
    r"\b(?:opposite\s+to|opposite|beside|next\s+to|near|behind|"
    r"in\s+front\s+of|adjacent\s+to)\b",
    re.IGNORECASE,
)

# Canonicalize common ASR and spoken-name variants before lookup.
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
    normalized = SHRI_PATTERN.sub("sri", normalized)
    normalized = BUS_STOP_PATTERN.sub("busstop", normalized)
    normalized = FILLER_PATTERN.sub(" ", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


def _rank_matches(
    rows: list[dict[str, Any]] | None,
    *,
    single_min_score: float = AUTO_SELECT_SCORE,
) -> list[dict[str, Any]]:
    """Drop weak matches and avoid auto-selecting a mediocre single match."""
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
        return candidates if top_score >= single_min_score else []

    second_score = float(candidates[1].get("match_score", 0.0))
    score_gap = top_score - second_score

    # A strong, clearly separated result can be selected automatically.
    if top_score >= AUTO_SELECT_SCORE and score_gap >= AUTO_SELECT_MARGIN:
        return candidates[:1]

    # Close candidates must be presented together so the user can clarify.
    close_candidates = [
        row
        for row in candidates
        if top_score - float(row.get("match_score", 0.0)) < AUTO_SELECT_MARGIN
    ]
    if len(close_candidates) >= 2:
        return close_candidates[:MAX_AMBIGUOUS_RESULTS]

    # A weak or medium-confidence single candidate must not trigger navigation.
    return candidates[:1] if top_score >= single_min_score else []


def _execute(query: Any) -> Any:
    return query.execute()


async def search_destinations(
    query: str,
    locality: str,
    *,
    http: httpx.AsyncClient,
    supabase: Any | None = None,
) -> DestinationSearchResult:
    relation = RELATION_PATTERN.search(query)
    has_relationship = relation is not None
    place_query = query[: relation.start()].strip() if relation else query
    landmark_query = query[relation.end() :].strip() if relation else query

    if supabase is not None:
        # The RPCs use a lower retrieval threshold; confidence and ambiguity
        # are handled here using their returned match_score values.
        places_result = _execute(
            supabase.rpc(
                "search_places",
                {
                    "search_text": place_query or query,
                    "min_score": 0.50,
                    "result_limit": 8,
                },
            )
        )
        landmarks_result = _execute(
            supabase.rpc(
                "search_landmarks",
                {
                    "search_text": landmark_query or query,
                    "min_score": 0.50,
                    "result_limit": 8,
                },
            )
        )
        if places_result.error or landmarks_result.error:
            raise ApiError(
                500,
                "Supabase search failed. Check that the schema and fuzzy search SQL "
                "functions have been applied.",
            )

        raw_places = places_result.data or []
        raw_landmarks = landmarks_result.data or []
        ranked_landmarks = _rank_matches(raw_landmarks, single_min_score=0.72)
        selected: list[tuple[str, dict[str, Any]]] = []

        if has_relationship:
            # Do not choose an unrelated shop just because its name is similar.
            # A relationship query needs a matched landmark and a stored FK to it.
            landmark_ids = {landmark["id"] for landmark in ranked_landmarks}
            related_places = [
                place
                for place in raw_places
                if place.get("landmark_id") and place.get("landmark_id") in landmark_ids
            ]
            selected = [
                ("place", place)
                for place in _rank_matches(related_places, single_min_score=0.76)
            ]
        else:
            combined = [
                ("place", place) for place in raw_places
            ] + [
                ("landmark", landmark) for landmark in raw_landmarks
            ]
            ranked = _rank_matches(
                [
                    {**row, "_search_kind": kind}
                    for kind, row in combined
                ]
            )
            selected = [
                (str(row.pop("_search_kind")), row)
                for row in ranked
            ]

        if selected:
            landmark_names = {
                str(landmark["id"]): str(landmark["name"])
                for landmark in raw_landmarks
                if landmark.get("id") and landmark.get("name")
            }
            local_results: list[Destination] = []

            for kind, item in selected:
                if kind == "landmark":
                    local_results.append(
                        Destination(
                            id=str(item["id"]),
                            name=str(item["name"]),
                            latitude=float(item["latitude"]),
                            longitude=float(item["longitude"]),
                            source="bolchaal",
                            category=item.get("category"),
                        )
                    )
                    continue

                landmark_reference = None
                landmark_id = item.get("landmark_id")
                if landmark_id:
                    reference_name = landmark_names.get(str(landmark_id))
                    if not reference_name:
                        reference = _execute(
                            supabase.table("landmarks")
                            .select("name")
                            .eq("id", landmark_id)
                            .maybe_single()
                        )
                        if not reference.error and reference.data:
                            reference_name = reference.data.get("name")
                    if reference_name:
                        landmark_reference = (
                            f"{item.get('landmark_relation') or 'near'} {reference_name}"
                        )

                local_results.append(
                    Destination(
                        id=str(item["id"]),
                        name=str(item["name"]),
                        latitude=float(item["latitude"]),
                        longitude=float(item["longitude"]),
                        source="bolchaal",
                        address=item.get("description"),
                        landmarkReference=landmark_reference,
                    )
                )

            return DestinationSearchResult(results=local_results, source="bolchaal")

    settings = get_settings()
    try:
        response = await http.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q": f"{place_query or query}, {locality}, India",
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
