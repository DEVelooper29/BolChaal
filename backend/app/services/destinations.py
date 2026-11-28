import re
import unicodedata
from dataclasses import dataclass
from typing import Any

import httpx

from ..errors import ApiError
from ..models import Destination
from ..settings import get_settings


COMMAND_PATTERN = re.compile(
    r"\b(?:please|take me to|take us to|navigate me to|navigate to|directions to|"
    r"route to|how do i get to|find|search for|go to|i want to go to)\b",
    re.IGNORECASE,
)
RELATION_PATTERN = re.compile(
    r"\b(?:opposite\s+to|opposite|beside|next\s+to|near|behind|"
    r"in\s+front\s+of|adjacent\s+to)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class DestinationSearchResult:
    results: list[Destination]
    source: str


def normalize_destination_query(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).lower()
    normalized = re.sub(r"[.,!?;:()\[\]{}\"'’]", " ", normalized)
    normalized = COMMAND_PATTERN.sub(" ", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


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
    local_results: list[Destination] = []

    if supabase is not None:
        places_result = _execute(
            supabase.rpc(
                "search_places",
                {
                    "search_text": place_query or query,
                    "min_score": 0.55,
                    "result_limit": 8,
                },
            )
        )
        landmarks_result = _execute(
            supabase.rpc(
                "search_landmarks",
                {
                    "search_text": landmark_query or query,
                    "min_score": 0.55,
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

        places = places_result.data or []
        landmarks = landmarks_result.data or []
        landmark_ids = {landmark["id"] for landmark in landmarks}
        matched_places = (
            [
                place
                for place in places
                if not place.get("landmark_id")
                or place.get("landmark_id") in landmark_ids
            ]
            if has_relationship and landmarks
            else places
        )

        for place in matched_places:
            landmark_reference = None
            if place.get("landmark_id"):
                reference = _execute(
                    supabase.table("landmarks")
                    .select("name")
                    .eq("id", place["landmark_id"])
                    .maybe_single()
                )
                if not reference.error and reference.data and reference.data.get("name"):
                    landmark_reference = (
                        f"{place.get('landmark_relation') or 'near'} "
                        f"{reference.data['name']}"
                    )
            local_results.append(
                Destination(
                    id=str(place["id"]),
                    name=str(place["name"]),
                    latitude=float(place["latitude"]),
                    longitude=float(place["longitude"]),
                    source="bolchaal",
                    address=place.get("description"),
                    landmarkReference=landmark_reference,
                )
            )

        if not matched_places and not has_relationship:
            for landmark in landmarks:
                local_results.append(
                    Destination(
                        id=str(landmark["id"]),
                        name=str(landmark["name"]),
                        latitude=float(landmark["latitude"]),
                        longitude=float(landmark["longitude"]),
                        source="bolchaal",
                        category=landmark.get("category"),
                    )
                )

    if local_results:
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

