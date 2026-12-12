import logging
from contextvars import ContextVar
from time import monotonic
from typing import TypeVar

import httpx
from pydantic import TypeAdapter, ValidationError

from .models import Enrichment, Landmark, NavigationProgress, Place, Route

T = TypeVar("T")
logger = logging.getLogger("uvicorn.error").getChild("bolchaal.agent")
trace_id = ContextVar("agent_request_id", default=None)


class ToolError(Exception):
    def __init__(self, path: str, credential_message: str | None = None):
        super().__init__(path)
        self.credential_message = credential_message


class NavigationTools:
    def __init__(self, http: httpx.AsyncClient):
        self.http = http

    async def request(self, schema: type[T], method: str, path: str, key=None, **kwargs) -> T:
        trace = trace_id.get()
        started = monotonic()
        logger.info("[agent] tool_started trace=%s endpoint=%s", trace, path)
        logger.debug("[agent] tool_input trace=%s method=%s endpoint=%s params=%r body=%r",
                     trace, method, path, kwargs.get("params"), kwargs.get("json"))
        try:
            headers = {"X-Request-ID": trace} if trace else {}
            response = await self.http.request(method, path, headers=headers, **kwargs)
            logger.debug("[agent] tool_output trace=%s endpoint=%s status=%s body=%r",
                         trace, path, response.status_code, response.text if logger.isEnabledFor(logging.DEBUG) else None)
            response.raise_for_status()
            value = response.json()
            result = TypeAdapter(schema).validate_python(value if key is None else value[key])
            logger.info("[agent] tool_completed trace=%s endpoint=%s status=%s duration_ms=%s",
                        trace, path, response.status_code, round((monotonic() - started) * 1000))
            return result
        except (httpx.HTTPError, ValueError, KeyError, TypeError, ValidationError) as exc:
            logger.warning("[agent] tool_failed trace=%s endpoint=%s reason=%s status=%s",
                           trace, path, type(exc).__name__,
                           exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None)
            credential_message = None
            if isinstance(exc, httpx.HTTPStatusError):
                try:
                    details = exc.response.json()
                    detail = (details.get("error") or details.get("detail")) if isinstance(details, dict) else None
                    if isinstance(detail, str) and detail.startswith("API credentials for "):
                        credential_message = detail
                except ValueError:
                    pass
            raise ToolError(path, credential_message) from exc

    async def search_destination(self, query: str, locality: str, start: dict | None = None,
                                 exclude: list[str] | None = None):
        params = {"q": query, "locality": locality}
        if start:
            params |= {"latitude": start["latitude"], "longitude": start["longitude"]}
        if exclude:
            params["exclude"] = exclude
        return await self.request(list[Place], "GET", "/api/places/search", "results",
                                  params=params)

    async def place_by_id(self, place_id: str):
        return await self.request(Place, "GET", "/api/places/by-id", params={"place_id": place_id})

    async def discover_places(self, start: dict):
        return await self.request(list[Place], "POST", "/api/places/discover", "results", json=start)

    async def get_nearby_landmarks(self, candidate_ids: list[str]):
        return await self.request(dict[str, list[Landmark]], "POST", "/api/places/nearby-landmarks",
                                  "landmarks", json={"candidateIds": candidate_ids})

    async def calculate_route(self, start: dict, destination: Place, travel_mode: str | None = None):
        return await self.request(Route, "POST", "/api/routes", json={
            "start": start,
            "destination": destination.model_dump(include={"latitude", "longitude"}),
            **({"travelMode": travel_mode} if travel_mode else {}),
        })

    async def get_route_landmarks(self, route: Route, personal_preferences=None):
        return await self.request(
            Enrichment, "POST", "/api/routes/landmarks",
            json=route.model_dump() | {"personalPreferences": personal_preferences or {}},
        )

    async def navigation_progress(self, route: dict, current: dict, *, accuracy=None, speed=None,
                                  update_interval_seconds=None,
                                  previous_distance=0, passed_ids=None, announced_ids=None):
        destination = route.get("destination") or route.get("snappedDestination")
        return await self.request(NavigationProgress, "POST", "/api/navigation/progress", json={
            "geometry": route["geometry"], "distanceMeters": route["distanceMeters"],
            "destination": destination, "current": current, "accuracy": accuracy, "speed": speed,
            "updateIntervalSeconds": update_interval_seconds, "travelMode": route.get("travelMode"),
            "previousDistance": previous_distance, "passedIds": passed_ids or [],
            "announcedIds": announced_ids or [], "steps": route.get("steps", []),
            "landmarks": route.get("landmarks", []),
        })
