import asyncio
import json
import math
from time import perf_counter
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import AliasChoices, BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from ..auth import AuthenticatedUser, require_user

from ..errors import ApiError, supabase_auth_error, SUPABASE_AUTH_MESSAGE
from ..logging import api_error, api_log, request_id, perf_elapsed, perf_span
from ..models import Coordinates, RouteRequest
from ..services.destinations import (
    normalize_destination_query, search_destinations,
)
from ..services.landmarks import (
    MINIMUM_CHECKPOINT_SPACING_METERS, CATEGORY_REPETITION_PENALTY,
    DEDUPLICATION_DISTANCE_METERS, DEFAULT_DEDUPLICATION_DISTANCE_METERS,
    UNNAMED_SIGNAL_DISTANCE_METERS,
    CATEGORY_CORRIDOR_METERS, DEFAULT_CATEGORY_CORRIDOR_METERS,
    evaluate_route_eligibility, signal_junction_id,
    FIXED_LANDMARK_BONUS, FIXED_LANDMARK_MIN_RELEVANCE,
    FIXED_LANDMARK_CATEGORIES, SIGNAL_JUNCTION_RADIUS_METERS,
    SIGNAL_JUNCTION_PAIR_LIMIT_METERS,
    cluster_route_landmarks, fetch_route_landmarks, landmark_relevance,
    select_nearby_references,
)
from ..services.routing import DEFAULT_WALKING_OSRM_URL, DEFAULT_CYCLING_OSRM_URL, calculate_route, cumulative_geometry_distances, haversine, route_segment_projections
from ..services.navigation_progress import evaluate_navigation_progress


router = APIRouter(prefix="/api", tags=["navigation"])


@router.get("/destination")
async def destination_search(
    request: Request,
    q: str | None = Query(default=None),
    locality: str = Query(default=""),
) -> dict[str, object]:
    raw_query = (q or "").strip()
    if not raw_query:
        raise ApiError(400, "Destination query is required.")
    query = normalize_destination_query(raw_query)
    if not query:
        raise ApiError(400, "Please say the destination name.")
    clean_locality = locality.strip()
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
        settings=request.app.state.settings,
        embedding_http=getattr(request.app.state, "embedding_http", None),
        locality=clean_locality,
        allow_external=True,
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
        osrm_timeout_seconds=settings.osrm_timeout_seconds,
        ors_api_key=settings.ors_api_key.get_secret_value() if settings.ors_api_key else None,
        ors_base_url=settings.ors_base_url,
        osrm_failover_timeout_seconds=settings.osrm_failover_timeout_seconds,
        ors_timeout_seconds=settings.ors_timeout_seconds,
        osrm_cooldown_seconds=settings.osrm_cooldown_seconds,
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
        settings=request.app.state.settings,
        embedding_http=getattr(request.app.state, "embedding_http", None),
        locality=locality.strip(),
        allow_external=True,
    )
    matches = [
        place.model_dump() | {"matchScore": score, "matchType": match_type}
        for place, score, match_type in zip(
            result.results, result.scores, result.match_types, strict=True
        )
    ]
    api_log("places/search", "search_completed", source=result.source, count=len(matches))
    return {"results": matches, "count": len(matches)}


@router.get("/places/by-id")
async def place_by_id(request: Request, place_id: str = Query(pattern=r"^(node|way|relation):[0-9]{1,18}$")):
    kind, osm_id = place_id.split(":")
    client = landmark_client(request)
    matches = await rows(lambda: client.table("landmarks")
                         .select("name,latitude,longitude,category")
                         .eq("osm_type", kind).eq("osm_id", osm_id))
    if not matches:
        raise ApiError(404, "That place is no longer in the catalog.")
    return matches[0] | {"id": place_id, "source": "bolchaal"}


class NearbyRequest(BaseModel):
    candidateIds: list[str] = Field(min_length=1)


def point(row):
    return Coordinates(latitude=row["latitude"], longitude=row["longitude"])


async def reference_places(client, geometry, radius, *, include_relevance=False):
    pad = radius / 110_000
    longitude_scale = math.cos(math.radians(max(abs(p.latitude) for p in geometry)))
    longitude_pad = pad / max(longitude_scale, 0.000001)
    south = min(p.latitude for p in geometry) - pad
    north = max(p.latitude for p in geometry) + pad
    west = min(p.longitude for p in geometry) - longitude_pad
    east = max(p.longitude for p in geometry) + longitude_pad

    def query():
        fields = "osm_type,osm_id,name,category,latitude,longitude"
        if include_relevance:
            fields += ",landmark_relevance"
        result = (client.table("landmarks").select(fields)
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


def parse_landmark_ids(values: list[str]) -> list[dict[str, object]]:
    parsed = []
    for value in values:
        kind, _, number = value.partition(":")
        parsed.append({"osmType": kind, "osmId": int(number)})
    return parsed


@router.get("/landmark-preferences/search")
async def search_landmark_preferences(
    request: Request,
    q: str = Query(min_length=2, max_length=100),
    user: AuthenticatedUser = Depends(require_user),
):
    # Reuse the same catalog retrieval, alias matching, fuzzy ranking, and
    # optional semantic retrieval as the normal destination search. Onboarding
    # remains authenticated, but it must not have a weaker search experience.
    client = landmark_client(request)
    query = normalize_destination_query(q.strip())
    if len(query) < 2:
        return {"results": []}
    result = await search_destinations(
        query,
        landmark_supabase=client,
        settings=request.app.state.settings,
        embedding_http=getattr(request.app.state, "embedding_http", None),
    )
    api_log(
        "landmark_preferences",
        "onboarding_search_completed",
        source=result.source,
        result_count=len(result.results),
    )
    return {
        "results": [
            item.model_dump(by_alias=True, exclude_none=True)
            for item in result.results
        ],
        "source": result.source,
    }


@router.get("/landmark-preferences")
async def get_landmark_preferences(
    request: Request,
    user: AuthenticatedUser = Depends(require_user),
):
    client = landmark_client(request)
    preferences = await rows(
        lambda: client.table("user_landmark_preferences")
        .select("osm_type,osm_id,onboarding_familiar,helpful_count,unhelpful_count")
        .eq("user_id", str(user.id))
    )
    scores = {}
    for row in preferences:
        familiarity = 0.15 if row.get("onboarding_familiar") else 0.0
        navigation = 0.08 * (
            int(row.get("helpful_count") or 0) - int(row.get("unhelpful_count") or 0)
        )
        scores[f"{row['osm_type']}:{row['osm_id']}"] = max(-0.15, min(0.20, familiarity + navigation))
    return {
        "personalPreferences": scores,
        "familiarLandmarkIds": [
            f"{row['osm_type']}:{row['osm_id']}"
            for row in preferences if row.get("onboarding_familiar")
        ],
    }


async def refresh_onboarding_landmark_relevance(client, landmark_ids: list[str]) -> None:
    """Refresh global relevance and log the persisted landmark values."""
    for landmark_id in landmark_ids:
        osm_type, _, raw_osm_id = landmark_id.partition(":")
        osm_id = int(raw_osm_id)
        try:
            refresh_result = await run_in_threadpool(
                lambda: client.rpc("refresh_landmark_global_relevance", {
                    "p_osm_type": osm_type,
                    "p_osm_id": osm_id,
                }).execute()
            )
            if getattr(refresh_result, "error", None):
                raise ValueError("Landmark relevance refresh failed.")

            # Read the persisted row after the refresh RPC so the log contains
            # the final score, not the pre-refresh value.
            landmark_result = await run_in_threadpool(
                lambda: client.table("landmarks")
                .select(
                    "osm_type,osm_id,name,landmark_relevance_baseline,"
                    "landmark_relevance,relevance_familiar_count,"
                    "relevance_positive_count,relevance_negative_count,updated_at"
                )
                .eq("osm_type", osm_type)
                .eq("osm_id", osm_id)
                .limit(1)
                .execute()
            )
            rows = landmark_result.data or []
            if rows:
                api_log(
                    "landmark_preferences",
                    "onboarding_landmark_relevance_updated",
                    landmark=rows[0],
                )
            else:
                api_error(
                    "landmark_preferences",
                    "onboarding_landmark_readback_empty",
                    osm_type=osm_type,
                    osm_id=osm_id,
                )
        except Exception as exc:
            api_error(
                "landmark_preferences",
                "async_relevance_refresh_failed",
                osm_type=osm_type,
                osm_id=osm_id,
                error_type=type(exc).__name__,
                database_code=str(getattr(exc, "code", None))[:40]
                if getattr(exc, "code", None) is not None else None,
            )


class LandmarkOnboardingRequest(BaseModel):
    landmarkNames: list[str] = Field(min_length=3, max_length=3)

    @field_validator("landmarkNames")
    @classmethod
    def validate_landmark_names(cls, value: list[str]) -> list[str]:
        cleaned = [item.strip() for item in value]
        if any(not item or len(item) > 100 for item in cleaned):
            raise ValueError("Provide three landmark names of up to 100 characters each.")
        return cleaned

class LandmarkFeedbackRequest(BaseModel):
    feedbackId: UUID
    landmarkIds: list[str] = Field(min_length=1, max_length=30)
    helpful: bool

    @field_validator("landmarkIds")
    @classmethod
    def validate_feedback_landmark_ids(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("Feedback contains duplicate landmarks.")
        for item in value:
            kind, separator, number = item.partition(":")
            if not separator or kind not in {"node", "way", "relation"} or not number.isascii() or not number.isdigit():
                raise ValueError("Invalid landmark ID.")
        return value


@router.post("/landmark-preferences/onboarding")
async def complete_landmark_onboarding(
    request: Request,
    body: LandmarkOnboardingRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_user),
):
    client = landmark_client(request)
    names = [name.strip() for name in body.landmarkNames]
    settings = request.app.state.settings

    # Resolve all three names through the same ranked destination search used
    # by navigation. A missing match is intentionally ignored; when several
    # candidates exist, the first result is the highest-ranked candidate.
    searches = await asyncio.gather(*(
        search_destinations(
            normalize_destination_query(name),
            landmark_supabase=client,
            settings=settings,
            embedding_http=getattr(request.app.state, "embedding_http", None),
        )
        for name in names
    ))
    matched_ids: list[str] = []
    for result in searches:
        if not result.results:
            continue
        candidate_id = result.results[0].id
        if candidate_id not in matched_ids:
            matched_ids.append(candidate_id)

    try:
        result = await run_in_threadpool(
            lambda: client.rpc("save_user_landmark_preferences", {
                "p_user_id": str(user.id),
                "p_landmark_ids": parse_landmark_ids(matched_ids),
            }).execute()
        )
        if getattr(result, "error", None):
            raise ValueError("Onboarding could not be saved.")
    except Exception as exc:
        # Supabase/PostgREST APIError exposes structured fields. Log only the
        # database code and a short, single-line message for diagnosis; never
        # include request payloads, credentials, or raw response bodies.
        db_message = getattr(exc, "message", None) or str(exc)
        if not isinstance(db_message, str):
            db_message = str(db_message)
        db_message = " ".join(db_message.split())[:240]
        db_code = getattr(exc, "code", None)
        api_error(
            "landmark_preferences",
            "onboarding_save_failed",
            reason=type(exc).__name__,
            database_code=str(db_code)[:40] if db_code is not None else None,
            database_message=db_message or None,
        )
        raise ApiError(400, "Your landmark names could not be saved. Please try again.") from exc

    if matched_ids:
        background_tasks.add_task(refresh_onboarding_landmark_relevance, client, matched_ids)

    api_log(
        "landmark_preferences",
        "onboarding_completed",
        provided_count=3,
        matched_count=len(matched_ids),
    )
    return {
        "completed": True,
        "matchedCount": len(matched_ids),
        "landmarkIds": matched_ids,
    }

@router.post("/navigation/landmark-feedback")
async def record_landmark_feedback(
    request: Request,
    body: LandmarkFeedbackRequest,
    user: AuthenticatedUser = Depends(require_user),
):
    client = landmark_client(request)
    parsed_landmark_ids = parse_landmark_ids(body.landmarkIds)
    try:
        result = await run_in_threadpool(
            lambda: client.rpc("record_landmark_feedback", {
                "p_user_id": str(user.id),
                "p_feedback_id": str(body.feedbackId),
                "p_landmark_ids": parsed_landmark_ids,
                "p_helpful": body.helpful,
            }).execute()
        )
        if getattr(result, "error", None):
            raise ValueError("Feedback could not be saved.")
        applied = int(result.data or 0)
    except Exception as exc:
        # Log only structured database details needed for diagnosis; never
        # include request payloads, credentials, or raw response bodies.
        db_message = getattr(exc, "message", None) or str(exc)
        if not isinstance(db_message, str):
            db_message = str(db_message)
        db_message = " ".join(db_message.split())[:240]
        db_code = getattr(exc, "code", None)
        api_error(
            "landmark_preferences",
            "feedback_save_failed",
            reason=type(exc).__name__,
            database_code=str(db_code)[:40] if db_code is not None else None,
            database_message=db_message or None,
        )
        raise ApiError(400, "Landmark feedback could not be saved.") from exc

    # Read back the persisted values after the RPC. This is best-effort so
    # diagnostic logging cannot turn a successful feedback write into a 400.
    try:
        osm_types = sorted({item["osmType"] for item in parsed_landmark_ids})
        osm_ids = sorted({item["osmId"] for item in parsed_landmark_ids})
        rows_result = await run_in_threadpool(
            lambda: client.table("landmarks")
            .select(
                "osm_type,osm_id,name,landmark_relevance_baseline,"
                "landmark_relevance,relevance_familiar_count,"
                "relevance_positive_count,relevance_negative_count,updated_at"
            )
            .in_("osm_type", osm_types)
            .in_("osm_id", osm_ids)
            .execute()
        )
        requested_pairs = {
            (item["osmType"], item["osmId"]) for item in parsed_landmark_ids
        }
        updated_landmarks = [
            row for row in (rows_result.data or [])
            if (row.get("osm_type"), row.get("osm_id")) in requested_pairs
        ]
        api_log(
            "landmark_preferences",
            "feedback_landmarks_updated",
            applied_count=applied,
            helpful=body.helpful,
            landmarks=updated_landmarks,
        )
    except Exception as exc:
        api_error(
            "landmark_preferences",
            "feedback_landmark_readback_failed",
            reason=type(exc).__name__,
            database_code=str(getattr(exc, "code", None))[:40]
            if getattr(exc, "code", None) is not None else None,
        )

    return {"saved": True, "updatedLandmarks": applied}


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
        references = await reference_places(
            client, [point(row) for row in candidates], radius, include_relevance=True,
        )
        for candidate in candidates:
            nearby = []
            for row in references:
                if row["id"] == candidate["id"]:
                    continue
                distance = haversine(point(candidate), point(row))
                if distance <= radius:
                    nearby.append({
                        "id": str(row["id"]), "name": row["name"],
                        "relevance": landmark_relevance(row.get("landmark_relevance")),
                        "distanceMeters": distance,
                    })
            matches[str(candidate["id"])] = select_nearby_references(nearby, radius)
    return {"landmarks": matches}


@router.post("/routes")
async def agent_route(request: Request, body: RouteRequest):
    settings = request.app.state.settings
    result = await calculate_route(body, http=request.app.state.http,
                                   osrm_base_url=settings.osrm_base_url,
                                   osrm_walking_base_url=getattr(settings, 'osrm_walking_base_url', DEFAULT_WALKING_OSRM_URL),
                                   osrm_cycling_base_url=getattr(settings, 'osrm_cycling_base_url', DEFAULT_CYCLING_OSRM_URL),
                                   osrm_timeout_seconds=settings.osrm_timeout_seconds,
                                   ors_api_key=settings.ors_api_key.get_secret_value() if settings.ors_api_key else None,
                                   ors_base_url=settings.ors_base_url,
                                   osrm_failover_timeout_seconds=settings.osrm_failover_timeout_seconds,
                                   ors_timeout_seconds=settings.ors_timeout_seconds,
                                   osrm_cooldown_seconds=settings.osrm_cooldown_seconds,
                                   )
    return result.model_dump(by_alias=True, exclude_none=True) | {
        "start": body.start.model_dump(), "destination": body.destination.model_dump(),
    }


class EnrichmentStep(BaseModel):
    index: int
    type: str | None = None
    modifier: str | None = None
    location: Coordinates = Field(validation_alias=AliasChoices("maneuverLocation", "location"))
    distanceAlongRoute: float


class EnrichmentRequest(BaseModel):
    geometry: list[Coordinates]
    distanceMeters: float = Field(ge=0)
    steps: list[EnrichmentStep]
    personalPreferences: dict[str, float] = Field(default_factory=dict)

    @field_validator("personalPreferences")
    @classmethod
    def validate_personal_preferences(cls, value: dict[str, float]) -> dict[str, float]:
        if len(value) > 5000 or any(
            not math.isfinite(score) or score < -0.15 or score > 0.20
            for score in value.values()
        ):
            raise ValueError("Personal landmark preference scores are invalid.")
        return value


class NavigationProgressRequest(BaseModel):
    geometry: list[Coordinates] = Field(min_length=1)
    distanceMeters: float = Field(ge=0)
    destination: Coordinates
    current: Coordinates
    accuracy: float | None = Field(default=None, ge=0)
    speed: float | None = Field(default=None, ge=0)
    updateIntervalSeconds: float | None = Field(default=None, gt=0, le=120)
    travelMode: Literal["car", "walking", "cycling"] | None = None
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
        travel_mode=body.travelMode,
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
async def route_landmarks(
    request: Request, body: EnrichmentRequest,
    debug_landmarks: bool = Query(default=False, alias="debugLandmarks"),
):
    client = landmark_client(request)
    if len(body.geometry) < 2:
        return {"landmarks": [], "landmarkStatus": "available" if client is not None else "unavailable"}
    settings = request.app.state.settings
    cumulative = cumulative_geometry_distances(body.geometry)
    length = cumulative[-1]
    if length <= 0:
        return {"landmarks": [], "landmarkStatus": "available" if client is not None else "unavailable"}
    scale = body.distanceMeters / length if body.distanceMeters > 0 else 1
    imported = await fetch_route_landmarks(
        client=client,
        route_geojson={"type": "LineString", "coordinates": [[p.longitude, p.latitude] for p in body.geometry]},
        geometry=body.geometry, cumulative_distances=cumulative,
        corridor_meters=settings.landmark_corridor_meters,
        max_landmarks=settings.max_route_landmarks, page_size=settings.landmark_rpc_page_size,
    )
    tolerance = settings.landmark_turn_tolerance_meters
    terminal_debug = getattr(settings, "landmark_debug_logs", False)
    collect_diagnostics = debug_landmarks or terminal_debug
    junction_anchors = [
        (step.index, step.location, step.distanceAlongRoute)
        for step in body.steps
        if step.type in {"turn", "end of road", "fork", "roundabout", "rotary", "exit roundabout", "exit rotary"}
        and step.modifier != "straight"
    ]
    signal_junctions = {}
    landmarks = []
    maneuver_distances = {}
    eligibility_details = {}
    rejected = []
    filter_started = perf_counter()
    projection_seconds = 0.0
    for landmark in imported.landmarks:
        row = landmark.model_dump(by_alias=True)
        coordinate = point(row)
        projection_started = perf_counter()
        projections = list(route_segment_projections(body.geometry, coordinate, cumulative))
        distance, progress, _ = min(projections, key=lambda p: (p[0], p[1]))
        projection_seconds += perf_counter() - projection_started
        nearby_steps = [
            step for step in body.steps if haversine(step.location, coordinate) <= tolerance
        ]
        ambiguous = any(
            other_distance <= max(10, distance + 5) and abs(other_progress - progress) * scale > 2 * tolerance
            for other_distance, other_progress, other_raw in projections if other_raw is not None
        )
        step = nearby_steps[0] if len(nearby_steps) == 1 and not ambiguous else None
        maneuver_index = (
            step.index if step and step.type not in {"arrive", "depart"}
            and abs(step.distanceAlongRoute - progress * scale) <= tolerance else None
        )
        eligibility = evaluate_route_eligibility(
            row, projections,
            corridor_meters=settings.landmark_corridor_meters,
            turn_tolerance_meters=tolerance, route_scale=scale,
            maneuver_associated=maneuver_index is not None,
        )
        if maneuver_index is not None and abs(step.distanceAlongRoute - eligibility.along * scale) > tolerance:
            maneuver_index = None
        item_id = str(row["id"])
        # All downstream scores and navigation ordering use the validated
        # projection. Preserve the original RPC distance in debug output.
        details = {
            "eligible": eligibility.reason is None,
            "categoryCorridorMeters": eligibility.corridor,
            "rpcDistanceFromRoute": row["distanceFromRoute"],
            "rpcRouteProgress": row["routeProgress"],
            "retrievedDistanceAlongRoute": row["distanceAlongRoute"],
            "projectionFraction": eligibility.raw_fraction,
            "junctionException": eligibility.junction_exception,
        }
        row.update(
            distanceFromRoute=eligibility.distance,
            distanceAlongRoute=eligibility.along,
            routeProgress=max(0.0, min(1.0, eligibility.along / length)),
            maneuverIndex=maneuver_index,
        )
        if eligibility.reason is not None:
            if collect_diagnostics:
                rejected.append(row | details | {
                    "selected": False, "reason": eligibility.reason,
                    "beatenById": None, "clusterId": None,
                    "dedupRepresentativeId": None,
                    "rankingScore": None, "adjustedRankingScore": None,
                })
            continue
        junction_id = signal_junction_id(row, junction_anchors, scale)
        if junction_id is not None:
            signal_junctions[item_id] = junction_id
        if collect_diagnostics:
            eligibility_details[item_id] = details
        if maneuver_index is not None:
            maneuver_distances[item_id] = haversine(step.location, coordinate)
        landmarks.append(row)
    filter_seconds = perf_counter() - filter_started
    perf_elapsed("landmarks.segment_projection", projection_seconds, candidate_count=len(imported.landmarks), segment_count=len(body.geometry) - 1)
    perf_elapsed("landmarks.eligibility_and_maneuvers", max(0.0, filter_seconds - projection_seconds), eligible_count=len(landmarks), candidate_count=len(imported.landmarks))
    diagnostics = [] if collect_diagnostics else None
    with perf_span("landmarks.ranking_total", debug=collect_diagnostics):
        clustered = cluster_route_landmarks(
            landmarks, settings.agent_landmark_cluster_meters,
            corridor_meters=settings.landmark_corridor_meters,
            turn_tolerance_meters=tolerance,
            maneuver_distances=maneuver_distances,
            signal_junctions=signal_junctions,
            personal_bonuses=body.personalPreferences,
            diagnostics=diagnostics,
        )
    api_log(
        "routes/landmarks", "clustered",
        input_count=len(imported.landmarks), eligible_count=len(landmarks), output_count=len(clustered),
        cluster_meters=settings.agent_landmark_cluster_meters,
        minimum_spacing_meters=MINIMUM_CHECKPOINT_SPACING_METERS,
    )
    result = {
        "landmarks": clustered,
        "landmarkStatus": imported.status,
    }
    diagnostics_started = perf_counter()
    if diagnostics is not None:
        deduplicated_count = sum(row["reason"] != "semantic_duplicate" for row in diagnostics)
        candidates = sorted(
            [row | eligibility_details[str(row["id"])] for row in diagnostics] + rejected,
            key=lambda row: (row["distanceAlongRoute"], row["id"]),
        )
        info = {
            "corridorMeters": settings.landmark_corridor_meters,
            "clusterMeters": settings.agent_landmark_cluster_meters,
            "minimumSpacingMeters": MINIMUM_CHECKPOINT_SPACING_METERS,
            "deduplicationDistanceMeters": DEDUPLICATION_DISTANCE_METERS | {
                "default": DEFAULT_DEDUPLICATION_DISTANCE_METERS,
                "unnamedTrafficSignals": UNNAMED_SIGNAL_DISTANCE_METERS,
            },
            "categoryRepetitionPenalty": CATEGORY_REPETITION_PENALTY,
            "fixedLandmarkBonus": FIXED_LANDMARK_BONUS,
            "fixedLandmarkMinRelevance": FIXED_LANDMARK_MIN_RELEVANCE,
            "fixedLandmarkCategories": sorted(FIXED_LANDMARK_CATEGORIES),
            "signalJunctionRadiusMeters": SIGNAL_JUNCTION_RADIUS_METERS,
            "signalJunctionPairLimitMeters": SIGNAL_JUNCTION_PAIR_LIMIT_METERS,
            "categoryCorridorsMeters": {
                category: min(limit, settings.landmark_corridor_meters)
                for category, limit in CATEGORY_CORRIDOR_METERS.items()
            } | {"default": min(DEFAULT_CATEGORY_CORRIDOR_METERS, settings.landmark_corridor_meters)},
            "eligibleCandidateCount": len(landmarks),
            "ineligibleCandidateCount": len(rejected),
            "deduplicatedCandidateCount": deduplicated_count,
            "maneuverToleranceMeters": tolerance,
            "weights": {"relevance": 0.65, "routeProximity": 0.20, "maneuverProximity": 0.15},
            "supabaseFetched": imported.fetched_count,
            "candidateCount": len(imported.landmarks),
            "selectedCount": len(clustered),
            "pagesFetched": imported.pages_fetched,
            "candidates": candidates,
        }
        if debug_landmarks:
            result["landmarkDiagnostics"] = info
        if terminal_debug:
            # One compact JSON line per candidate makes a complete trace easy
            # to copy from PowerShell. Keep it opt-in and out of the API body
            # and persistent application logs unless explicitly captured.
            trace = request_id.get()
            metadata = {key: value for key, value in info.items() if key != "candidates"}
            stage_summary = {
                "retrieved": [row["id"] for row in candidates],
                "eligible": [row["id"] for row in candidates if row["eligible"]],
                "deduplicated": [
                    row["id"] for row in candidates
                    if row["eligible"] and row["reason"] != "semantic_duplicate"
                ],
                "clusterWinners": [
                    row["id"] for row in candidates if row.get("clusterWinnerId") == row["id"]
                ],
                "selected": [row["id"] for row in clustered],
            }
            lines = [
                f"=== LANDMARK DEBUG BEGIN trace={trace} ===",
                json.dumps({"stage": "settings", **metadata}, ensure_ascii=True),
                json.dumps({"stage": "junction_anchors", "anchors": [
                    {"index": index, "latitude": location.latitude, "longitude": location.longitude,
                     "distanceAlongRoute": along}
                    for index, location, along in junction_anchors
                ]}, ensure_ascii=True),
                json.dumps({"stage": "pipeline", **stage_summary}, ensure_ascii=True),
                *(json.dumps({"stage": "candidate", **row}, ensure_ascii=True) for row in candidates),
                json.dumps({"stage": "final", "landmarks": clustered}, ensure_ascii=True),
                f"=== LANDMARK DEBUG END trace={trace} ===",
            ]
            print("\n".join(lines), flush=True)
    perf_elapsed("landmarks.debug_output", perf_counter() - diagnostics_started, enabled=collect_diagnostics, terminal=terminal_debug)
    return result
