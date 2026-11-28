from fastapi import APIRouter, Query, Request

from ..errors import ApiError
from ..logging import api_log
from ..models import RouteRequest
from ..services.destinations import normalize_destination_query, search_destinations
from ..services.routing import calculate_route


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

