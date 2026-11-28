import math
from typing import Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ..errors import ApiError
from ..logging import api_error, api_log
from ..models import Coordinates, RouteRequest, RouteResult
from ..services.destinations import normalize_destination_query, search_destinations
from ..services.routing import calculate_route, haversine, route_projections
from ..settings import get_settings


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
    supabase = getattr(request.app.state, "supabase", None)
    api_log(
        "destination",
        "request_started",
        query_characters=len(query),
        locality_characters=len(clean_locality),
        supabase_configured=supabase is not None,
    )
    result = await search_destinations(
        query,
        clean_locality,
        http=request.app.state.http,
        supabase=supabase,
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
async def route(request: Request, body: RouteRequest) -> dict[str, object]:
    result = await calculate_route(
        body,
        http=request.app.state.http,
        supabase=getattr(request.app.state, "supabase", None),
    )
    api_log(
        "route",
        "completed",
        distance_meters=round(result.distance_meters),
        duration_seconds=round(result.duration_seconds),
        step_count=len(result.steps),
        landmark_count=len(result.landmarks),
    )
    return result.model_dump(by_alias=True, exclude_none=True)


def database(request: Request):
    client = getattr(request.app.state, "supabase", None)
    if client is None:
        raise ApiError(503, "Place database is unavailable.")
    return client


async def rows(build_query):
    result = []
    offset = 0
    while True:
        try:
            page = await run_in_threadpool(build_query().range(offset, offset + 199).execute)
            if getattr(page, "error", None):
                raise ValueError("Database query failed")
        # except Exception as exc:
        #     if offset and getattr(exc, "code", None) == "PGRST103":
        #         return result
        #     raise ApiError(502, "Place database query failed.") from exc
        except Exception as exc:
            if offset and getattr(exc, "code", None) == "PGRST103":
                return result

            import traceback
            traceback.print_exc()

            api_error("places", "database_query_failed", reason=type(exc).__name__, code=getattr(exc, "code", None))
            raise ApiError(502, "Place database query failed.") from exc
        if not page.data:
            return result
        result.extend(page.data)
        offset += len(page.data)


@router.get("/places/search")
async def scored_search(
    request: Request, q: str = Query(min_length=1, max_length=250),
    locality: str = "", source: Literal["local", "external"] = "local",
):
    query = normalize_destination_query(q.strip())
    if not query:
        raise ApiError(400, "Destination query is required.")
    if source == "external":
        result = await search_destinations(
            query, locality.strip() or "Siddapura, Bengaluru", http=request.app.state.http,
        )
        matches = [item.model_dump() | {"matchScore": None} for item in result.results]
    else:
        matches = [
            {
                "id": str(row["id"]), "name": row["name"], "latitude": row["latitude"],
                "longitude": row["longitude"], "address": row.get("description"),
                "locality": row.get("locality"), "source": "bolchaal", "matchScore": row["match_score"],
            }
            for row in await rows(lambda: database(request).rpc("search_agent_places", {
                "search_text": query, "min_score": 0, "search_locality": locality,
            }).order("match_score", desc=True).order("id"))
            if row["match_score"] > 0
        ]
    api_log("places/search", "search_completed", source=source, count=len(matches))
    return {"results": matches, "count": len(matches)}


class NearbyRequest(BaseModel):
    candidateIds: list[str] = Field(min_length=1)


def point(row):
    return Coordinates(latitude=row["latitude"], longitude=row["longitude"])


async def reference_places(client, geometry, radius, minimum_relevance=0.65):
    pad = radius / 110_000
    longitude_scale = math.cos(math.radians(max(abs(p.latitude) for p in geometry)))
    longitude_pad = pad / max(longitude_scale, 0.000001)
    south = min(p.latitude for p in geometry) - pad
    north = max(p.latitude for p in geometry) + pad
    west = min(p.longitude for p in geometry) - longitude_pad
    east = max(p.longitude for p in geometry) + longitude_pad

    def query():
        result = (
            client.table("places").select("id,name,category,latitude,longitude,landmark_relevance,description")
            .eq("is_active", True).gte("landmark_relevance", minimum_relevance)
            .gte("latitude", south).lte("latitude", north)
        )
        if west >= -180 and east <= 180:
            result = result.gte("longitude", west).lte("longitude", east)
        return result.order("id")

    return await rows(query)


@router.post("/places/discover")
async def discover_places(request: Request, start: Coordinates):
    radius = 3000
    references = await reference_places(database(request), [start], radius, minimum_relevance=0)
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
    client = database(request)
    matches = {}
    radius = get_settings().nearby_landmark_radius_meters
    for offset in range(0, len(body.candidateIds), 100):
        candidates = await rows(
            lambda: client.table("places").select("id,latitude,longitude").eq("is_active", True)
            .in_("id", body.candidateIds[offset:offset + 100]).order("id")
        )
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
                        "relevance": row["landmark_relevance"], "distanceMeters": distance,
                    })
            nearby.sort(key=lambda item: (
                -(0.7 * item["relevance"] + 0.3 * (1 - item["distanceMeters"] / radius)),
                item["distanceMeters"], item["id"],
            ))
            matches[str(candidate["id"])] = nearby[:3]
    return {"landmarks": matches}


@router.post("/routes")
async def agent_route(request: Request, body: RouteRequest):
    result = await calculate_route(body, http=request.app.state.http, include_maneuvers=True)
    return result.model_dump(by_alias=True, exclude_none=True) | {
        "start": body.start.model_dump(), "destination": body.destination.model_dump(),
    }


@router.post("/routes/landmarks")
async def route_landmarks(request: Request, body: RouteResult):
    if len(body.geometry) < 2:
        return {"landmarks": []}
    references = await reference_places(database(request), body.geometry, 80)
    length = sum(haversine(a, b) for a, b in zip(body.geometry, body.geometry[1:]))
    scale = body.distance_meters / length if length else 1
    tolerance = get_settings().landmark_turn_tolerance_meters
    landmarks = []
    for row in references:
        coordinate = point(row)
        projections = list(route_projections(body.geometry, coordinate))
        distance, progress = min(projections)
        if distance > 80:
            continue
        progress *= scale
        nearby_steps = [
            step for step in body.steps
            if step.location is not None and step.distance_along_route is not None
            and haversine(step.location, coordinate) <= tolerance
        ]
        ambiguous_projection = any(
            other_distance <= max(10, distance + 5) and abs(other_progress * scale - progress) > 2 * tolerance
            for other_distance, other_progress in projections
        )
        step = nearby_steps[0] if len(nearby_steps) == 1 and not ambiguous_projection else None
        landmarks.append({
            "id": str(row["id"]), "name": row["name"], "category": row["category"],
            "relevance": row["landmark_relevance"], "distanceFromRoute": distance,
            "distanceAlongRoute": progress, "side": "near route",
            "maneuverIndex": step.index if step and step.type not in {"arrive", "depart"}
            and abs(step.distance_along_route - progress) <= tolerance else None,
        })
    return {"landmarks": sorted(landmarks, key=lambda item: (item["distanceAlongRoute"], item["id"]))}
