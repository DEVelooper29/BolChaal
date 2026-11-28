import math
from typing import Literal

from fastapi import APIRouter, Query, Request
from pydantic import AliasChoices, BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ..errors import ApiError
from ..logging import api_error, api_log
from ..models import Coordinates, RouteRequest
from ..services.destinations import (
    normalize_destination_query, score_landmark_destinations, search_destinations,
    search_external_destinations,
)
from ..services.landmarks import fetch_route_landmarks
from ..services.routing import calculate_route, cumulative_geometry_distances, haversine, route_projections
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
        result = await search_external_destinations(
            query, locality.strip() or "Siddapura, Bengaluru", http=request.app.state.http,
        )
        matches = [item.model_dump() | {"matchScore": None} for item in result.results]
    else:
        catalog = getattr(request.app.state, "supabase", None)
        imported = getattr(request.app.state, "landmark_supabase", None)
        if catalog is None and imported is None:
            raise ApiError(503, "Place database is unavailable.")
        scored = []
        if catalog is not None:
            try:
                scored = await rows(lambda: catalog.rpc("search_agent_places", {
                    "search_text": query, "min_score": 0, "search_locality": locality,
                }).order("match_score", desc=True).order("id"))
            except ApiError:
                if imported is None:
                    raise
                api_error("places/search", "curated_search_unavailable_trying_imported")
        if imported is not None and not any(row["match_score"] >= 0.40 for row in scored):
            scored += await score_landmark_destinations(query, landmark_supabase=imported)
        matches = [
            {
                "id": str(row["id"]), "name": row["name"], "latitude": row["latitude"],
                "longitude": row["longitude"], "address": row.get("description"),
                "category": row.get("category"), "locality": row.get("locality"),
                "source": "bolchaal", "matchScore": row["match_score"],
            }
            for row in sorted(scored, key=lambda row: (-row["match_score"], str(row["id"])))
            if row["match_score"] > 0
        ]
    api_log("places/search", "search_completed", source=source, count=len(matches))
    return {"results": matches, "count": len(matches)}


class NearbyRequest(BaseModel):
    candidateIds: list[str] = Field(min_length=1)


def point(row):
    return Coordinates(latitude=row["latitude"], longitude=row["longitude"])


async def reference_places(client, geometry, radius, minimum_relevance=0.65, *, imported=False):
    pad = radius / 110_000
    longitude_scale = math.cos(math.radians(max(abs(p.latitude) for p in geometry)))
    longitude_pad = pad / max(longitude_scale, 0.000001)
    south = min(p.latitude for p in geometry) - pad
    north = max(p.latitude for p in geometry) + pad
    west = min(p.longitude for p in geometry) - longitude_pad
    east = max(p.longitude for p in geometry) + longitude_pad

    def query():
        if imported:
            result = client.table("landmarks").select("osm_type,osm_id,name,category,latitude,longitude")
        else:
            result = (client.table("places")
                      .select("id,name,category,latitude,longitude,landmark_relevance")
                      .eq("is_active", True).gte("landmark_relevance", minimum_relevance))
        result = result.gte("latitude", south).lte("latitude", north)
        if west >= -180 and east <= 180:
            result = result.gte("longitude", west).lte("longitude", east)
        return result.order("osm_type").order("osm_id") if imported else result.order("id")

    results = await rows(query)
    if imported:
        return [row | {"id": f"{row['osm_type']}:{row['osm_id']}", "landmark_relevance": 1.0} for row in results]
    return results


@router.post("/places/discover")
async def discover_places(request: Request, start: Coordinates):
    radius = 3000
    catalog = getattr(request.app.state, "supabase", None)
    imported = getattr(request.app.state, "landmark_supabase", None)
    if catalog is None and imported is None:
        raise ApiError(503, "Place database is unavailable.")
    references = await reference_places(catalog, [start], radius, minimum_relevance=0) if catalog else []
    if not references and imported is not None:
        references = await reference_places(imported, [start], radius, imported=True)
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
    catalog = getattr(request.app.state, "supabase", None)
    imported = getattr(request.app.state, "landmark_supabase", None)
    if catalog is None and imported is None:
        raise ApiError(503, "Place database is unavailable.")
    matches = {}
    radius = get_settings().nearby_landmark_radius_meters
    for offset in range(0, len(body.candidateIds), 100):
        ids = body.candidateIds[offset:offset + 100]
        local_ids = [key for key in ids if ":" not in key]
        imported_ids = [key.split(":", 1)[1] for key in ids
                        if key.partition(":")[0] in {"node", "way", "relation"}
                        and key.partition(":")[2].isascii() and key.partition(":")[2].isdigit()]
        candidates = []
        if catalog is not None and local_ids:
            candidates.extend(await rows(
                lambda: catalog.table("places").select("id,latitude,longitude").eq("is_active", True)
                .in_("id", local_ids).order("id")
            ))
        if imported is not None and imported_ids:
            found = await rows(lambda: imported.table("landmarks")
                               .select("osm_type,osm_id,latitude,longitude").in_("osm_id", imported_ids)
                               .order("osm_type").order("osm_id"))
            candidates.extend(row | {"id": key} for row in found
                              if (key := f"{row['osm_type']}:{row['osm_id']}") in ids)
        if not candidates:
            continue
        geometry = [point(row) for row in candidates]
        references = await reference_places(catalog, geometry, radius) if catalog is not None else []
        if imported is not None and (imported_ids or not references):
            references += await reference_places(imported, geometry, radius, imported=True)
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
    result = await calculate_route(body, http=request.app.state.http,
                                   osrm_base_url=request.app.state.settings.osrm_base_url)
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


@router.post("/routes/landmarks")
async def route_landmarks(request: Request, body: EnrichmentRequest):
    if len(body.geometry) < 2:
        return {"landmarks": [], "landmarkStatus": "available"}
    settings = request.app.state.settings
    cumulative = cumulative_geometry_distances(body.geometry)
    length = cumulative[-1]
    scale = body.distanceMeters / length if length else 1
    imported = await fetch_route_landmarks(
        client=getattr(request.app.state, "landmark_supabase", None),
        route_geojson={"type": "LineString", "coordinates": [[p.longitude, p.latitude] for p in body.geometry]},
        geometry=body.geometry, cumulative_distances=cumulative,
        corridor_meters=settings.landmark_corridor_meters,
        max_landmarks=settings.max_route_landmarks, page_size=settings.landmark_rpc_page_size,
    )
    catalog = getattr(request.app.state, "supabase", None)
    curated = []
    if catalog is not None:
        try:
            curated = await reference_places(catalog, body.geometry, 80)
        except ApiError:
            if imported.status == "unavailable":
                raise
            api_error("routes/landmarks", "curated_lookup_failed")
    if catalog is None and imported.status == "unavailable":
        raise ApiError(503, "Route landmarks are unavailable.")
    tolerance = settings.landmark_turn_tolerance_meters
    landmarks = []
    seen = set()
    candidates = [*curated, *(item.model_dump(by_alias=True) for item in imported.landmarks)]
    for row in candidates:
        coordinate = point(row)
        projections = list(route_projections(body.geometry, coordinate, cumulative))
        distance, progress = min(projections)
        if distance > (settings.landmark_corridor_meters if "osmId" in row else 80):
            continue
        key = (row["name"].strip().casefold(), round(progress / 20))
        if key in seen:
            continue
        seen.add(key)
        nearby_steps = [
            step for step in body.steps if haversine(step.location, coordinate) <= tolerance
        ]
        ambiguous = any(
            other_distance <= max(10, distance + 5) and abs(other_progress - progress) * scale > 2 * tolerance
            for other_distance, other_progress in projections
        )
        step = nearby_steps[0] if len(nearby_steps) == 1 and not ambiguous else None
        landmarks.append(row | {
            "id": str(row["id"]), "distanceFromRoute": distance, "distanceAlongRoute": progress,
            "routeProgress": progress / length if length else 0, "side": row.get("side", "near route"),
            "source": row.get("source", "bolchaal"), "aliases": row.get("aliases", []),
            "relevance": row.get("landmark_relevance", 1.0),
            "maneuverIndex": step.index if step and step.type not in {"arrive", "depart"}
            and abs(step.distanceAlongRoute - progress * scale) <= tolerance else None,
        })
    return {
        "landmarks": sorted(landmarks, key=lambda item: (item["distanceAlongRoute"], item["id"])),
        "landmarkStatus": "truncated" if imported.status == "truncated" else "available",
    }
