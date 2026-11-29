import asyncio
from dataclasses import dataclass
from typing import Any, Literal

from ..logging import api_error
from ..errors import ApiError, supabase_auth_error, SUPABASE_AUTH_MESSAGE
from ..models import Coordinates, RouteLandmark


LandmarkStatus = Literal["available", "unavailable", "truncated"]


@dataclass(frozen=True)
class LandmarkResult:
    landmarks: list[RouteLandmark]
    status: LandmarkStatus
    fetched_count: int = 0
    pages_fetched: int = 0


def cluster_route_landmarks(
    landmarks: list[dict[str, Any]], cluster_meters: float,
) -> list[dict[str, Any]]:
    """Keep one stable, useful checkpoint from each bounded route-distance cluster.

    Clusters are anchored at their first landmark, so a chain of close points
    cannot accidentally grow into one enormous cluster. Maneuver-associated
    landmarks win; otherwise the point closest to the route is preferred.
    """
    if not landmarks:
        return []
    ordered = sorted(
        landmarks,
        key=lambda item: (float(item["distanceAlongRoute"]), str(item["id"])),
    )
    clusters: list[list[dict[str, Any]]] = []
    for landmark in ordered:
        distance = float(landmark["distanceAlongRoute"])
        if not clusters or distance - float(clusters[-1][0]["distanceAlongRoute"]) >= cluster_meters:
            clusters.append([landmark])
        else:
            clusters[-1].append(landmark)

    def checkpoint_key(item: dict[str, Any]) -> tuple[object, ...]:
        return (
            item.get("maneuverIndex") is None,
            float(item.get("distanceFromRoute") or 0),
            -float(item.get("relevance") or 0),
            str(item["id"]),
        )

    selected = sorted(
        (min(cluster, key=checkpoint_key) for cluster in clusters),
        key=lambda item: float(item["distanceAlongRoute"]),
    )

    # An anchored cluster prevents a long chain of nearby POIs from swallowing
    # an entire route, but a cluster boundary can leave two selected points only
    # a few metres apart. Coalesce those boundary neighbours as well. This gives
    # the live navigator genuinely spaced checkpoints instead of asking it to
    # announce two shops at practically the same location.
    spaced: list[dict[str, Any]] = []
    for landmark in selected:
        if (
            spaced
            and float(landmark["distanceAlongRoute"])
            - float(spaced[-1]["distanceAlongRoute"]) < cluster_meters
        ):
            spaced[-1] = min((spaced[-1], landmark), key=checkpoint_key)
        else:
            spaced.append(landmark)
    return sorted(spaced, key=lambda item: float(item["distanceAlongRoute"]))


def _project_onto_route(
    point: Coordinates,
    geometry: list[Coordinates],
    cumulative_distances: list[float],
) -> float:
    from .routing import distance_to_segment_meters

    if len(geometry) < 2:
        return 0.0
    best_distance = float("inf")
    best_along = 0.0
    for index, (start, end) in enumerate(zip(geometry, geometry[1:])):
        distance, fraction = distance_to_segment_meters(point, start, end)
        if distance < best_distance:
            segment_length = cumulative_distances[index + 1] - cumulative_distances[index]
            best_distance = distance
            best_along = cumulative_distances[index] + segment_length * fraction
    return best_along


def _fetch_page(
    client: Any,
    route_geojson: dict[str, Any],
    corridor_meters: float,
    start: int,
    end: int,
) -> list[dict[str, Any]]:
    response = (
        client.rpc(
            "get_route_landmarks",
            {
                "route_geojson": route_geojson,
                "corridor_meters": corridor_meters,
            },
        )
        .range(start, end)
        .execute()
    )
    error = getattr(response, "error", None)
    if error:
        raise RuntimeError(str(error))
    return list(response.data or [])


async def fetch_route_landmarks(
    *,
    client: Any | None,
    route_geojson: dict[str, Any],
    geometry: list[Coordinates],
    cumulative_distances: list[float],
    corridor_meters: float,
    max_landmarks: int,
    page_size: int,
) -> LandmarkResult:
    if client is None:
        return LandmarkResult([], "unavailable")

    rows: list[dict[str, Any]] = []
    pages_fetched = 0
    try:
        while len(rows) <= max_landmarks:
            start = len(rows)
            count = min(page_size, max_landmarks + 1 - start)
            page = await asyncio.to_thread(
                _fetch_page,
                client,
                route_geojson,
                corridor_meters,
                start,
                start + count - 1,
            )
            pages_fetched += 1
            rows.extend(page)
            if len(page) < count:
                break
    except Exception as exc:
        api_error("route", "landmark_rpc_failed", reason=type(exc).__name__)
        if supabase_auth_error(exc):
            raise ApiError(502, SUPABASE_AUTH_MESSAGE) from exc
        return LandmarkResult([], "unavailable", len(rows), pages_fetched)

    truncated = len(rows) > max_landmarks
    unique: dict[tuple[str, str], RouteLandmark] = {}
    for row in rows[:max_landmarks]:
        osm_type = str(row["osm_type"])
        osm_id = str(row["osm_id"])
        key = (osm_type, osm_id)
        if key in unique:
            continue
        latitude = float(row["latitude"])
        longitude = float(row["longitude"])
        distance_along = _project_onto_route(
            Coordinates(latitude=latitude, longitude=longitude),
            geometry,
            cumulative_distances,
        )
        unique[key] = RouteLandmark(
            id=f"{osm_type}:{osm_id}",
            osmId=osm_id,
            osmType=osm_type,
            name=str(row["name"]),
            aliases=list(row.get("aliases") or []),
            category=row.get("category"),
            latitude=latitude,
            longitude=longitude,
            source="openstreetmap",
            distanceFromRoute=float(row.get("distance_from_route") or 0.0),
            distanceAlongRoute=distance_along,
            routeProgress=float(row.get("route_progress") or 0.0),
            side="near route",
        )
    landmarks = sorted(unique.values(), key=lambda item: item.distance_along_route)
    return LandmarkResult(
        landmarks,
        "truncated" if truncated else "available",
        len(rows),
        pages_fetched,
    )
