import math
from typing import Any

import httpx

from ..errors import ApiError
from ..logging import api_error
from ..models import Coordinates, RouteLandmark, RouteRequest, RouteResult, RouteStep


EARTH_RADIUS_METERS = 6_371_000
ATTRIBUTION = "Routing by OSRM; map data © OpenStreetMap contributors."
MAX_REFERENCE_DISTANCE_METERS = 80
MIN_LANDMARK_RELEVANCE = 0.65
MAX_ROUTE_LANDMARKS = 8


def instruction(step: dict[str, Any]) -> str:
    maneuver = step.get("maneuver") or {}
    maneuver_type = maneuver.get("type") or "continue"
    modifier = f" {maneuver['modifier']}" if maneuver.get("modifier") else ""
    road = f" onto {step['name']}" if step.get("name") else ""
    instructions = {
        "depart": "Start",
        "arrive": "You have arrived",
        "turn": f"Turn{modifier}{road}",
        "new name": f"Continue{road}",
        "merge": f"Merge{modifier}{road}",
        "on ramp": f"Take the ramp{modifier}{road}",
        "off ramp": f"Take the exit{modifier}{road}",
        "fork": f"Keep{modifier}{road}",
        "continue": f"Continue{road}",
        "end of road": f"At the end of the road, turn{modifier}",
        "roundabout": "Enter the roundabout",
        "roundabout turn": "At the roundabout, take the exit",
    }
    return instructions.get(maneuver_type, f"Continue{road}")


def haversine(a: Coordinates, b: Coordinates) -> float:
    latitude_delta = math.radians(b.latitude - a.latitude)
    longitude_delta = math.radians(b.longitude - a.longitude)
    latitude_a = math.radians(a.latitude)
    latitude_b = math.radians(b.latitude)
    value = (
        math.sin(latitude_delta / 2) ** 2
        + math.cos(latitude_a)
        * math.cos(latitude_b)
        * math.sin(longitude_delta / 2) ** 2
    )
    return 2 * EARTH_RADIUS_METERS * math.asin(math.sqrt(value))


def distance_to_segment_meters(
    point: Coordinates, start: Coordinates, end: Coordinates
) -> tuple[float, float]:
    latitude_scale = 111_320
    longitude_scale = 111_320 * math.cos(math.radians(point.latitude))
    point_x = (point.longitude - start.longitude) * longitude_scale
    point_y = (point.latitude - start.latitude) * latitude_scale
    end_x = (end.longitude - start.longitude) * longitude_scale
    end_y = (end.latitude - start.latitude) * latitude_scale
    denominator = end_x * end_x + end_y * end_y
    fraction = (
        0.0
        if denominator == 0
        else max(0.0, min(1.0, (point_x * end_x + point_y * end_y) / denominator))
    )
    delta_x = point_x - fraction * end_x
    delta_y = point_y - fraction * end_y
    return math.sqrt(delta_x * delta_x + delta_y * delta_y), fraction


def point_along_route(
    route: list[Coordinates], point: Coordinates
) -> tuple[float, float]:
    best_distance = math.inf
    distance_along = 0.0
    accumulated = 0.0
    for index in range(len(route) - 1):
        start, end = route[index], route[index + 1]
        segment_length = haversine(start, end)
        distance, fraction = distance_to_segment_meters(point, start, end)
        if distance < best_distance:
            best_distance = distance
            distance_along = accumulated + segment_length * fraction
        accumulated += segment_length
    return best_distance, distance_along


async def calculate_route(
    route_request: RouteRequest,
    *,
    http: httpx.AsyncClient,
    supabase: Any | None = None,
) -> RouteResult:
    start = route_request.start
    destination = route_request.destination
    url = (
        "https://router.project-osrm.org/route/v1/driving/"
        f"{start.longitude},{start.latitude};"
        f"{destination.longitude},{destination.latitude}"
    )
    try:
        response = await http.get(
            url,
            params={"overview": "full", "geometries": "geojson", "steps": "true"},
            timeout=20.0,
        )
    except httpx.HTTPError as exc:
        raise ApiError(502, "Routing service is unavailable.") from exc
    if not response.is_success:
        raise ApiError(502, "Routing service is unavailable.")
    try:
        data = response.json()
    except ValueError as exc:
        raise ApiError(404, "No route found for this destination.") from exc
    if (
        not isinstance(data, dict)
        or data.get("code") != "Ok"
        or not data.get("routes")
    ):
        raise ApiError(404, "No route found for this destination.")

    route = data["routes"][0]
    coordinates = [
        Coordinates(latitude=float(latitude), longitude=float(longitude))
        for longitude, latitude in route["geometry"]["coordinates"]
    ]
    steps = [
        RouteStep(
            instruction=instruction(step),
            distance=float(step["distance"]),
            duration=float(step["duration"]),
            name=step.get("name"),
            type=(step.get("maneuver") or {}).get("type"),
        )
        for leg in route.get("legs", [])
        for step in leg.get("steps", [])
        if float(step.get("distance", 0)) > 1
    ]

    route_landmarks: list[tuple[float, float, RouteLandmark]] = []
    reference_rows: list[dict[str, Any]] = []
    if supabase is not None:
        try:
            result = (
                supabase.table("places")
                .select(
                    "id,name,category,latitude,longitude,landmark_relevance,is_active"
                )
                .eq("is_active", True)
                .gte("landmark_relevance", MIN_LANDMARK_RELEVANCE)
                .limit(500)
                .execute()
            )
            # Successful Supabase Python responses expose .data. Query failures
            # raise an exception from execute() rather than returning .error.
            reference_rows = result.data or []
        except Exception as exc:
            # Route references are enrichment only; keep the route usable even
            # when the optional landmark query fails.
            api_error(
                "route",
                "supabase_reference_places_failed",
                error_type=type(exc).__name__,
            )

    for row in reference_rows:
            relevance = float(row.get("landmark_relevance") or 0.0)
            if relevance < MIN_LANDMARK_RELEVANCE:
                continue
            distance_from, distance_along = point_along_route(
                coordinates,
                Coordinates(
                    latitude=float(row["latitude"]),
                    longitude=float(row["longitude"]),
                ),
            )
            if distance_from <= MAX_REFERENCE_DISTANCE_METERS:
                # Relevance is the prominence weight; proximity breaks ties and
                # favours reference points that are close to the route line.
                proximity_score = 1.0 - (
                    distance_from / MAX_REFERENCE_DISTANCE_METERS
                )
                priority_score = 0.70 * relevance + 0.30 * proximity_score
                route_landmarks.append(
                    (
                        priority_score,
                        distance_along,
                        RouteLandmark(
                            name=str(row["name"]),
                            category=row.get("category"),
                            distanceAlongRoute=distance_along,
                            side="near route",
                        ),
                    )
                )
    selected_landmarks = sorted(
        route_landmarks, key=lambda item: item[0], reverse=True
    )[:MAX_ROUTE_LANDMARKS]
    ordered_landmarks = [
        landmark
        for _, _, landmark in sorted(
            selected_landmarks, key=lambda item: item[1]
        )
    ]
    return RouteResult(
        distanceMeters=float(route["distance"]),
        durationSeconds=float(route["duration"]),
        geometry=coordinates,
        steps=steps,
        landmarks=ordered_landmarks,
        attribution=ATTRIBUTION,
    )
