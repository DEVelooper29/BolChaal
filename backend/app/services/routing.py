import asyncio
import math
from time import monotonic
from typing import Any
from dataclasses import dataclass
from uuid import uuid4

import httpx

from ..errors import ApiError
from ..logging import api_log, perf_span
from ..models import Coordinates, LandmarkDiagnostics, RouteRequest, RouteResult, RouteStep
from .landmarks import fetch_route_landmarks


DEFAULT_WALKING_OSRM_URL = "https://routing.openstreetmap.de/routed-foot"
DEFAULT_CYCLING_OSRM_URL = "https://routing.openstreetmap.de/routed-bike"
_public_routing_lock = asyncio.Lock()
_last_public_routing_request = 0.0


async def _get_osrm(http, url, **kwargs):
    # Public FOSSGIS service: at most one request/second per backend process.
    if url.startswith("https://routing.openstreetmap.de/") or url.startswith("https://router.project-osrm.org/"):
        global _last_public_routing_request
        async with _public_routing_lock:
            await asyncio.sleep(max(0, 1.0 - (monotonic() - _last_public_routing_request)))
            _last_public_routing_request = monotonic()
            return await http.get(url, headers={"User-Agent": "BolChaal/1.0 (https://github.com/DEVelooper29/BolChaal)"}, **kwargs)
    return await http.get(url, **kwargs)


EARTH_RADIUS_METERS = 6_371_000
ATTRIBUTION = "Routing by OSRM; map data © OpenStreetMap contributors."
ORS_ATTRIBUTION = "© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors."
DEFAULT_ORS_URL = "https://api.heigit.org/openrouteservice"
_OSRM_RETRY_AFTER: dict[str, float] = {}
_ORS_PROFILES = {"car": "driving-car", "walking": "foot-walking", "cycling": "cycling-regular"}
_ORS_MANEUVERS = {
    0: ("turn", "left"), 1: ("turn", "right"),
    2: ("turn", "sharp left"), 3: ("turn", "sharp right"),
    4: ("turn", "slight left"), 5: ("turn", "slight right"),
    6: ("continue", "straight"), 7: ("roundabout", None),
    8: ("exit roundabout", None), 9: ("turn", "uturn"),
    10: ("arrive", None), 11: ("depart", None),
    12: ("fork", "left"), 13: ("fork", "right"),
}


@dataclass
class ProviderRoute:
    geometry: list[Coordinates]
    distance: float
    duration: float
    snapped_start: Coordinates
    snapped_destination: Coordinates
    steps: list[RouteStep]
    attribution: str


def _nonnegative(value: Any) -> float:
    result = float(value)
    if not math.isfinite(result) or result < 0:
        raise ValueError("Invalid routing metric")
    return result


def _decode_geometry(raw: Any) -> list[Coordinates]:
    if not isinstance(raw, list) or len(raw) < 2:
        raise ValueError("Invalid routing geometry")
    return [Coordinates(latitude=lat, longitude=lon) for lon, lat in raw]


def _decode_osrm(data: Any) -> ProviderRoute:
    if not isinstance(data, dict):
        raise ValueError("Invalid OSRM response")
    if data.get("code") in {"NoRoute", "NoSegment"}:
        raise ApiError(404, "No route found for this destination.")
    if data.get("code") != "Ok" or not data.get("routes"):
        raise ValueError("Invalid OSRM response")
    route = data["routes"][0]
    geometry = _decode_geometry(route["geometry"]["coordinates"])
    waypoints = data.get("waypoints") or []
    steps = _steps(route, geometry[0])
    if not steps:
        raise ValueError("Missing navigation steps")
    for step in steps:
        _nonnegative(step.distance)
        _nonnegative(step.duration)
    return ProviderRoute(
        geometry, _nonnegative(route["distance"]), _nonnegative(route["duration"]),
        _coordinates(waypoints[0].get("location") if waypoints else None, geometry[0]),
        _coordinates(waypoints[-1].get("location") if len(waypoints) > 1 else None, geometry[-1]),
        steps, ATTRIBUTION,
    )


def _decode_ors(data: Any) -> ProviderRoute:
    feature = data["features"][0]
    if feature["geometry"]["type"] != "LineString":
        raise ValueError("Invalid ORS geometry")
    geometry = _decode_geometry(feature["geometry"]["coordinates"])
    properties = feature["properties"]
    summary = properties["summary"]
    steps: list[RouteStep] = []
    distance_along = duration_along = 0.0
    for segment in properties["segments"]:
        for raw in segment["steps"]:
            start_index, end_index = raw["way_points"]
            if (type(start_index) is not int or type(end_index) is not int
                    or not 0 <= start_index <= end_index < len(geometry)):
                raise ValueError("Invalid ORS step geometry indices")
            kind, modifier = _ORS_MANEUVERS[raw["type"]]
            distance = _nonnegative(raw["distance"])
            duration = _nonnegative(raw["duration"])
            instruction_text = raw["instruction"]
            if not isinstance(instruction_text, str) or not instruction_text.strip():
                raise ValueError("Missing ORS instruction")
            steps.append(RouteStep(
                index=len(steps), instruction=instruction_text,
                distance=distance, duration=duration,
                name=raw.get("name") or None, type=kind, modifier=modifier,
                maneuverLocation=geometry[start_index],
                distanceAlongRoute=distance_along, durationAlongRoute=duration_along,
                exit=raw.get("exit_number"),
            ))
            distance_along += distance
            duration_along += duration
    if not steps or steps[0].type != "depart" or steps[-1].type != "arrive":
        raise ValueError("Incomplete ORS navigation steps")
    return ProviderRoute(
        geometry, _nonnegative(summary["distance"]), _nonnegative(summary["duration"]),
        geometry[0], geometry[-1], steps, ORS_ATTRIBUTION,
    )


async def _request_osrm(http, url: str, timeout: float, travel_mode: str) -> ProviderRoute:
    try:
        with perf_span("routing.osrm_request", travel_mode=travel_mode):
            async with asyncio.timeout(timeout):
                response = await _get_osrm(
                    http, url,
                    params={"overview": "full", "geometries": "geojson", "steps": "true"},
                    timeout=timeout,
                )
        if not response.is_success:
            if response.status_code == 400:
                data = response.json()
                if isinstance(data, dict) and data.get("code") in {"NoRoute", "NoSegment"}:
                    raise ApiError(404, "No route found for this destination.")
            raise ApiError(502, "Routing service is unavailable.")
        return _decode_osrm(response.json())
    except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError) as exc:
        api_log("routing", "osrm_failed", reason=type(exc).__name__)
        raise ApiError(502, "Routing service is unavailable.") from exc


async def _request_ors(http, request: RouteRequest, base: str, key: str, timeout: float) -> ProviderRoute:
    profile = _ORS_PROFILES[request.travel_mode]
    try:
        with perf_span("routing.ors_request", travel_mode=request.travel_mode):
            async with asyncio.timeout(timeout):
                response = await http.post(
                    f"{base.rstrip('/')}/v2/directions/{profile}/geojson",
                    headers={"Authorization": key, "Accept": "application/geo+json"},
                    json={"coordinates": [[request.start.longitude, request.start.latitude],
                                          [request.destination.longitude, request.destination.latitude]],
                          "instructions": True, "language": "en", "units": "m"},
                    timeout=timeout, follow_redirects=False,
                )
        if not response.is_success:
            if response.status_code == 404:
                data = response.json()
                if isinstance(data, dict) and isinstance(data.get("error"), dict) and data["error"].get("code") in {2009, 2010}:
                    raise ApiError(404, "No route found for this destination.")
            api_log("routing", "ors_http_error", status=response.status_code)
            raise ApiError(502, "Routing service is unavailable.")
        return _decode_ors(response.json())
    except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError) as exc:
        api_log("routing", "ors_failed", reason=type(exc).__name__)
        raise ApiError(502, "Routing service is unavailable.") from exc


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
    return 2 * EARTH_RADIUS_METERS * math.asin(math.sqrt(max(0.0, value)))


def cumulative_geometry_distances(route: list[Coordinates]) -> list[float]:
    if not route:
        return []
    distances = [0.0]
    for start, end in zip(route, route[1:]):
        distances.append(distances[-1] + haversine(start, end))
    return distances


def segment_projection_meters(
    point: Coordinates, start: Coordinates, end: Coordinates
) -> tuple[float, float, float | None]:
    """Return finite-segment distance, clamped fraction and raw fraction.

    A zero-length segment has no valid perpendicular projection.
    """
    latitude_scale = 111_320
    longitude_scale = 111_320 * math.cos(math.radians(point.latitude))
    point_x = (point.longitude - start.longitude) * longitude_scale
    point_y = (point.latitude - start.latitude) * latitude_scale
    end_x = (end.longitude - start.longitude) * longitude_scale
    end_y = (end.latitude - start.latitude) * latitude_scale
    denominator = end_x * end_x + end_y * end_y
    raw_fraction = None if denominator == 0 else (point_x * end_x + point_y * end_y) / denominator
    fraction = 0.0 if raw_fraction is None else max(0.0, min(1.0, raw_fraction))
    delta_x = point_x - fraction * end_x
    delta_y = point_y - fraction * end_y
    return math.sqrt(delta_x * delta_x + delta_y * delta_y), fraction, raw_fraction


def distance_to_segment_meters(
    point: Coordinates, start: Coordinates, end: Coordinates
) -> tuple[float, float]:
    distance, fraction, _ = segment_projection_meters(point, start, end)
    return distance, fraction


def route_segment_projections(route: list[Coordinates], point: Coordinates, cumulative: list[float]):
    """Yield distance, along-route position, and unclamped projection per segment."""
    for index, (start, end) in enumerate(zip(route, route[1:])):
        distance, fraction, raw_fraction = segment_projection_meters(point, start, end)
        yield distance, cumulative[index] + (cumulative[index + 1] - cumulative[index]) * fraction, raw_fraction


def route_projections(route: list[Coordinates], point: Coordinates, cumulative: list[float]):
    for distance, along, _ in route_segment_projections(route, point, cumulative):
        yield distance, along


def _coordinates(value: Any, fallback: Coordinates) -> Coordinates:
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return Coordinates(latitude=float(value[1]), longitude=float(value[0]))
    return fallback


def _steps(route: dict[str, Any], fallback: Coordinates) -> list[RouteStep]:
    result: list[RouteStep] = []
    cumulative_distance = 0.0
    cumulative_duration = 0.0
    for leg in route.get("legs") or []:
        for step in leg.get("steps") or []:
            maneuver = step.get("maneuver") or {}
            distance = float(step.get("distance") or 0.0)
            duration = float(step.get("duration") or 0.0)
            result.append(
                RouteStep(
                    index=len(result),
                    instruction=instruction(step),
                    distance=distance,
                    duration=duration,
                    name=step.get("name") or None,
                    type=maneuver.get("type"),
                    modifier=maneuver.get("modifier"),
                    maneuverLocation=_coordinates(maneuver.get("location"), fallback),
                    bearingBefore=maneuver.get("bearing_before"),
                    bearingAfter=maneuver.get("bearing_after"),
                    distanceAlongRoute=cumulative_distance,
                    durationAlongRoute=cumulative_duration,
                    exit=maneuver.get("exit"),
                )
            )
            cumulative_distance += distance
            cumulative_duration += duration
    return result


async def calculate_route(
    route_request: RouteRequest,
    *,
    http: httpx.AsyncClient,
    landmark_supabase: Any | None = None,
    landmark_corridor_meters: float = 100.0,
    max_route_landmarks: int = 2000,
    landmark_rpc_page_size: int = 1000,
    include_landmark_diagnostics: bool = False,
    osrm_base_url: str = "https://router.project-osrm.org",
    osrm_walking_base_url: str = DEFAULT_WALKING_OSRM_URL,
    osrm_cycling_base_url: str = DEFAULT_CYCLING_OSRM_URL,
    osrm_timeout_seconds: float = 60.0,
    ors_api_key: str | None = None,
    ors_base_url: str = DEFAULT_ORS_URL,
    osrm_failover_timeout_seconds: float = 6.0,
    ors_timeout_seconds: float = 8.0,
    osrm_cooldown_seconds: float = 30.0,
) -> RouteResult:
    start = route_request.start
    destination = route_request.destination
    base_url = {"car": osrm_base_url, "walking": osrm_walking_base_url, "cycling": osrm_cycling_base_url}[route_request.travel_mode]
    # OSRM chooses the travel profile via its preprocessed graph, not this URL token.
    url = (
        f"{base_url.rstrip('/')}/route/v1/driving/"
        f"{start.longitude},{start.latitude};{destination.longitude},{destination.latitude}"
    )
    primary_error: ApiError | None = None
    provider_route: ProviderRoute | None = None
    if ors_api_key and monotonic() < _OSRM_RETRY_AFTER.get(base_url, 0):
        api_log("routing", "osrm_cooldown", travel_mode=route_request.travel_mode)
        primary_error = ApiError(502, "Routing service is unavailable.")
    else:
        try:
            timeout = min(osrm_timeout_seconds, osrm_failover_timeout_seconds) if ors_api_key else osrm_timeout_seconds
            provider_route = await _request_osrm(http, url, timeout, route_request.travel_mode)
            _OSRM_RETRY_AFTER.pop(base_url, None)
        except ApiError as exc:
            primary_error = exc
            if ors_api_key and exc.status_code == 502:
                _OSRM_RETRY_AFTER[base_url] = monotonic() + osrm_cooldown_seconds
    if provider_route is None:
        if not ors_api_key:
            raise primary_error
        api_log("routing", "fallback_started", provider="openrouteservice", travel_mode=route_request.travel_mode)
        try:
            provider_route = await _request_ors(http, route_request, ors_base_url, ors_api_key, ors_timeout_seconds)
        except ApiError as exc:
            if primary_error.status_code == 404 and exc.status_code == 404:
                raise ApiError(404, "No route found for this destination.") from exc
            raise ApiError(502, "Routing service is unavailable.") from exc
        api_log("routing", "fallback_completed", provider="openrouteservice", travel_mode=route_request.travel_mode)

    with perf_span("routing.geometry_decode"):
        geometry = provider_route.geometry
        cumulative_distances = cumulative_geometry_distances(geometry)
        route_geojson = {"type": "LineString", "coordinates": [
            [point.longitude, point.latitude] for point in geometry
        ]}
    landmark_result = await fetch_route_landmarks(
        client=landmark_supabase,
        route_geojson=route_geojson,
        geometry=geometry,
        cumulative_distances=cumulative_distances,
        corridor_meters=landmark_corridor_meters,
        max_landmarks=max_route_landmarks,
        page_size=landmark_rpc_page_size,
    )
    progress_segments = [0] * 10
    for landmark in landmark_result.landmarks:
        segment = min(9, max(0, int(landmark.route_progress * 10)))
        progress_segments[segment] += 1
    return RouteResult(
        travelMode=route_request.travel_mode,
        routeId=str(uuid4()),
        distanceMeters=provider_route.distance,
        durationSeconds=provider_route.duration,
        geometry=geometry,
        cumulativeDistances=cumulative_distances,
        geometryLengthMeters=cumulative_distances[-1],
        snappedStart=provider_route.snapped_start,
        snappedDestination=provider_route.snapped_destination,
        steps=provider_route.steps,
        landmarks=landmark_result.landmarks,
        landmarkStatus=landmark_result.status,
        landmarkDiagnostics=(
            LandmarkDiagnostics(
                supabaseFetched=landmark_result.fetched_count,
                backendReturned=len(landmark_result.landmarks),
                pagesFetched=landmark_result.pages_fetched,
                progressSegments=progress_segments,
            )
            if include_landmark_diagnostics
            else None
        ),
        attribution=provider_route.attribution,
    )
