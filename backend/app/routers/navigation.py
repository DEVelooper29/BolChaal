import math
from typing import Literal

from fastapi import APIRouter, Query, Request
from pydantic import AliasChoices, BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ..errors import ApiError, supabase_auth_error, SUPABASE_AUTH_MESSAGE
from ..logging import api_error, api_log
from ..models import Coordinates, RouteRequest
from ..services.destinations import (
    normalize_destination_query, search_destinations,
)
from ..services.landmarks import cluster_route_landmarks, fetch_route_landmarks
from ..services.routing import DEFAULT_WALKING_OSRM_URL, DEFAULT_CYCLING_OSRM_URL, calculate_route, cumulative_geometry_distances, haversine, route_projections
from ..services.navigation_progress import evaluate_navigation_progress


router = APIRouter(prefix="/api", tags=["navigation"])


@router.get("/destination")
async def destination_search(
    request: Request,
    q: str | None = Query(default=None),
    locality: str = Query(default="Siddapura, Bengaluru"),
) -> dict[str, object]:
    raw_query = (q or "").strip()
    if not raw_query:
        raise ApiError(400, "Destination query is required.")
    query = normalize_destination_query(raw_query)
    if not query:
        raise ApiError(400, "Please say the destination name.")
    clean_locality = locality.strip() or "Siddapura, Bengaluru"
    landmark_supabase = getattr(request.app.state, "landmark_supabase", None)
    api_log(
        "destination",
        "request_started",
        query_characters=len(query),
        locality_characters=len(clean_locality),
        supabase_configured=landmark_supabase is not None,
    )
    result = await search_destinations(
        query,
        landmark_supabase=landmark_supabase,
    )
    api_log(
        "destination",
        "completed",
        source=result.source,
        result_count=len(result.results),
    )
    return {
        "results": [
            item.model_dump(by_alias=True, exclude_none=True) for item in result.results
        ],
        "source": result.source,
    }


@router.post("/route")
async def route(
    request: Request,
    body: RouteRequest,
    debug_landmarks: bool = Query(default=False, alias="debugLandmarks"),
) -> dict[str, object]:
    settings = request.app.state.settings
    result = await calculate_route(
        body,
        http=request.app.state.http,
        landmark_supabase=getattr(request.app.state, "landmark_supabase", None),
        landmark_corridor_meters=settings.landmark_corridor_meters,
        max_route_landmarks=settings.max_route_landmarks,
        landmark_rpc_page_size=settings.landmark_rpc_page_size,
        include_landmark_diagnostics=debug_landmarks,
        osrm_base_url=settings.osrm_base_url,
        osrm_walking_base_url=getattr(settings, 'osrm_walking_base_url', DEFAULT_WALKING_OSRM_URL),
        osrm_cycling_base_url=getattr(settings, 'osrm_cycling_base_url', DEFAULT_CYCLING_OSRM_URL),
    )
    api_log(
        "route",
        "completed",
        distance_meters=round(result.distance_meters),
        duration_seconds=round(result.duration_seconds),
        step_count=len(result.steps),
        landmark_count=len(result.landmarks),
        landmark_status=result.landmark_status,
    )
    return result.model_dump(by_alias=True, exclude_none=True)


async def rows(build_query):
    result = []
    offset = 0
    while True:
        try:
            page = await run_in_threadpool(build_query().range(offset, offset + 199).execute)
            if getattr(page, "error", None):
                raise ValueError("Database query failed")
        except Exception as exc:
            if offset and getattr(exc, "code", None) == "PGRST103":
                return result
            api_error("places", "database_query_failed", reason=type(exc).__name__, code=getattr(exc, "code", None))
            if supabase_auth_error(exc):
                raise ApiError(502, SUPABASE_AUTH_MESSAGE) from exc
            raise ApiError(502, "Place database query failed.") from exc
        if not page.data:
            return result
        result.extend(page.data)
        offset += len(page.data)


@router.get("/places/search")
async def scored_search(
    request: Request, q: str = Query(min_length=1, max_length=250),
    locality: str = "", source: Literal["local"] = "local",
    latitude: float | None = Query(default=None, ge=-90, le=90),
    longitude: float | None = Query(default=None, ge=-180, le=180),
    exclude: list[str] = Query(default=[]),
):
    query = normalize_destination_query(q.strip())
    if not query:
        raise ApiError(400, "Destination query is required.")
    result = await search_destinations(
        query, landmark_supabase=getattr(request.app.state, "landmark_supabase", None),
        origin=(latitude, longitude) if latitude is not None and longitude is not None else None,
        excluded_ids=set(exclude),
    )
    matches = [
        place.model_dump() | {"matchScore": score, "matchType": match_type}
        for place, score, match_type in zip(
            result.results, result.scores, result.match_types, strict=True
        )
    ]
    api_log("places/search", "search_completed", source=result.source, count=len(matches))
    return {"results": matches, "count": len(matches)}


class NearbyRequest(BaseModel):
    candidateIds: list[str] = Field(min_length=1)


def point(row):
    return Coordinates(latitude=row["latitude"], longitude=row["longitude"])


async def reference_places(client, geometry, radius):
    pad = radius / 110_000
    longitude_scale = math.cos(math.radians(max(abs(p.latitude) for p in geometry)))
    longitude_pad = pad / max(longitude_scale, 0.000001)
    south = min(p.latitude for p in geometry) - pad
    north = max(p.latitude for p in geometry) + pad
    west = min(p.longitude for p in geometry) - longitude_pad
    east = max(p.longitude for p in geometry) + longitude_pad

    def query():
        result = (client.table("landmarks").select("osm_type,osm_id,name,category,latitude,longitude")
                  .gte("latitude", south).lte("latitude", north))
        if west >= -180 and east <= 180:
            result = result.gte("longitude", west).lte("longitude", east)
        return result.order("osm_type").order("osm_id")

    return [row | {"id": f"{row['osm_type']}:{row['osm_id']}"} for row in await rows(query)]


def landmark_client(request: Request):
    client = getattr(request.app.state, "landmark_supabase", None)
    if client is None:
        raise ApiError(503, "API credentials for SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are missing. Please configure them and try again.")
    return client


@router.post("/places/discover")
async def discover_places(request: Request, start: Coordinates):
    radius = 3000
    references = await reference_places(landmark_client(request), [start], radius)
    nearby = []
    for row in references:
        distance = haversine(start, point(row))
        if distance <= radius:
            nearby.append({
                "id": str(row["id"]), "name": row["name"], "category": row["category"],
                "latitude": row["latitude"], "longitude": row["longitude"],
                "source": "bolchaal", "distanceMeters": round(distance),
            })
    nearby.sort(key=lambda place: (place["distanceMeters"], place["id"]))
    api_log("places/discover", "discovery_completed", count=len(nearby))
    return {"results": nearby[:5]}


@router.post("/places/nearby-landmarks")
async def nearby_landmarks(request: Request, body: NearbyRequest):
    client = landmark_client(request)
    matches = {}
    radius = request.app.state.settings.nearby_landmark_radius_meters
    for offset in range(0, len(body.candidateIds), 100):
        ids = set(body.candidateIds[offset:offset + 100])
        osm_ids = {number for key in ids for kind, _, number in [key.partition(":")]
                   if kind in {"node", "way", "relation"} and number.isascii() and number.isdigit()}
        if not osm_ids:
            continue
        found = await rows(lambda: client.table("landmarks")
                           .select("osm_type,osm_id,latitude,longitude").in_("osm_id", sorted(osm_ids))
                           .order("osm_type").order("osm_id"))
        candidates = [row | {"id": key} for row in found
                      if (key := f"{row['osm_type']}:{row['osm_id']}") in ids]
        if not candidates:
            continue
        references = await reference_places(client, [point(row) for row in candidates], radius)
        for candidate in candidates:
            nearby = []
            for row in references:
                if row["id"] == candidate["id"]:
                    continue
                distance = haversine(point(candidate), point(row))
                if distance <= radius:
                    nearby.append({
                        "id": str(row["id"]), "name": row["name"],
                        "relevance": 1.0, "distanceMeters": distance,
                    })
            nearby.sort(key=lambda item: (item["distanceMeters"], item["id"]))
            matches[str(candidate["id"])] = nearby[:3]
    return {"landmarks": matches}


@router.post("/routes")
async def agent_route(request: Request, body: RouteRequest):
    settings = request.app.state.settings
    result = await calculate_route(body, http=request.app.state.http,
                                   osrm_base_url=settings.osrm_base_url,
                                   osrm_walking_base_url=getattr(settings, 'osrm_walking_base_url', DEFAULT_WALKING_OSRM_URL),
                                   osrm_cycling_base_url=getattr(settings, 'osrm_cycling_base_url', DEFAULT_CYCLING_OSRM_URL))
    return result.model_dump(by_alias=True, exclude_none=True) | {
        "start": body.start.model_dump(), "destination": body.destination.model_dump(),
    }


class EnrichmentStep(BaseModel):
    index: int
    type: str | None = None
    location: Coordinates = Field(validation_alias=AliasChoices("maneuverLocation", "location"))
    distanceAlongRoute: float


class EnrichmentRequest(BaseModel):
    geometry: list[Coordinates]
    distanceMeters: float = Field(ge=0)
    steps: list[EnrichmentStep]


class NavigationProgressRequest(BaseModel):
    geometry: list[Coordinates] = Field(min_length=1)
    distanceMeters: float = Field(ge=0)
    destination: Coordinates
    current: Coordinates
    accuracy: float | None = Field(default=None, ge=0)
    speed: float | None = Field(default=None, ge=0)
    updateIntervalSeconds: float | None = Field(default=None, gt=0, le=120)
    previousDistance: float = Field(default=0, ge=0)
    passedIds: list[str] = Field(default_factory=list)
    announcedIds: list[str] = Field(default_factory=list)
    steps: list[dict] = Field(default_factory=list)
    landmarks: list[dict] = Field(default_factory=list)


@router.post("/navigation/progress")
async def navigation_progress(body: NavigationProgressRequest):
    result = evaluate_navigation_progress(
        geometry=body.geometry, route_distance=body.distanceMeters,
        current=body.current, destination=body.destination,
        steps=body.steps, landmarks=body.landmarks,
        previous_distance=body.previousDistance,
        passed_ids=set(body.passedIds), announced_ids=set(body.announcedIds),
        accuracy=body.accuracy,
        speed=body.speed, update_interval_seconds=body.updateIntervalSeconds,
    )
    api_log("navigation/progress", "evaluated", navigation_event=result["event"],
            should_speak=result["shouldSpeak"], passed_count=len(result["passedIds"]),
            distance_to_landmark=round(result["distanceToNextLandmark"], 1)
            if result["distanceToNextLandmark"] is not None else None,
            landmark_warning_distance=round(result["landmarkWarningDistance"], 1),
            effective_speed=round(result["effectiveSpeed"], 2),
            checkpoint_gap=round(result["checkpointGapMeters"], 1)
            if result["checkpointGapMeters"] is not None else None,
            following_gets_early_cue=result["followingNeedsEarlyCue"])
    return result


@router.post("/routes/landmarks")
async def route_landmarks(request: Request, body: EnrichmentRequest):
    client = landmark_client(request)
    if len(body.geometry) < 2:
        return {"landmarks": [], "landmarkStatus": "available" if client is not None else "unavailable"}
    settings = request.app.state.settings
    cumulative = cumulative_geometry_distances(body.geometry)
    length = cumulative[-1]
    scale = body.distanceMeters / length if length else 1
    imported = await fetch_route_landmarks(
        client=client,
        route_geojson={"type": "LineString", "coordinates": [[p.longitude, p.latitude] for p in body.geometry]},
        geometry=body.geometry, cumulative_distances=cumulative,
        corridor_meters=settings.landmark_corridor_meters,
        max_landmarks=settings.max_route_landmarks, page_size=settings.landmark_rpc_page_size,
    )
    tolerance = settings.landmark_turn_tolerance_meters
    landmarks = []
    for landmark in imported.landmarks:
        row = landmark.model_dump(by_alias=True)
        coordinate = point(row)
        projections = list(route_projections(body.geometry, coordinate, cumulative))
        distance, progress = min(projections)
        nearby_steps = [
            step for step in body.steps if haversine(step.location, coordinate) <= tolerance
        ]
        ambiguous = any(
            other_distance <= max(10, distance + 5) and abs(other_progress - progress) * scale > 2 * tolerance
            for other_distance, other_progress in projections
        )
        step = nearby_steps[0] if len(nearby_steps) == 1 and not ambiguous else None
        landmarks.append(row | {
            "relevance": 1.0,
            "maneuverIndex": step.index if step and step.type not in {"arrive", "depart"}
            and abs(step.distanceAlongRoute - progress * scale) <= tolerance else None,
        })
    clustered = cluster_route_landmarks(
        landmarks, settings.agent_landmark_cluster_meters,
    )
    api_log(
        "routes/landmarks", "clustered",
        input_count=len(landmarks), output_count=len(clustered),
        cluster_meters=settings.agent_landmark_cluster_meters,
    )
    return {
        "landmarks": clustered,
        "landmarkStatus": imported.status,
    }
