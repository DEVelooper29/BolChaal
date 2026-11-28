import logging
from contextvars import ContextVar
from time import monotonic
from typing import TypeVar

import httpx
from pydantic import TypeAdapter, ValidationError

from .models import Landmark, Place, Route, RouteLandmark

T = TypeVar("T")
logger = logging.getLogger("uvicorn.error").getChild("bolchaal.agent")
trace_id = ContextVar("agent_request_id", default=None)


class ToolError(Exception):
    pass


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
            raise ToolError(path) from exc

    async def search_destination(self, query: str, locality: str, source: str):
        return await self.request(list[Place], "GET", "/api/places/search", "results",
                                  params={"q": query, "locality": locality, "source": source})

    async def discover_places(self, start: dict):
        return await self.request(list[Place], "POST", "/api/places/discover", "results", json=start)

    async def get_nearby_landmarks(self, candidate_ids: list[str]):
        return await self.request(dict[str, list[Landmark]], "POST", "/api/places/nearby-landmarks",
                                  "landmarks", json={"candidateIds": candidate_ids})

    async def calculate_route(self, start: dict, destination: Place):
        return await self.request(Route, "POST", "/api/routes", json={
            "start": start,
            "destination": destination.model_dump(include={"latitude", "longitude"}),
        })

    async def get_route_landmarks(self, route: Route):
        return await self.request(list[RouteLandmark], "POST", "/api/routes/landmarks",
                                  "landmarks", json=route.model_dump())
