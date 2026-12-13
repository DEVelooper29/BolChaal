"""Optional Nominatim-compatible geocoder for explicit destination searches.

Public OSMF use is opt-in, single-instance only, and subject to:
https://operations.osmfoundation.org/policies/nominatim/
"""
import asyncio
from collections import OrderedDict
from time import monotonic
from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from ..logging import api_error
from ..models import Destination
from ..settings import Settings


_PUBLIC_HOST = "nominatim.openstreetmap.org"
_PUBLIC_INTERVAL = 1.1
_PUBLIC_CACHE_TTL = 24 * 60 * 60
_PUBLIC_CACHE_SIZE = 2048
_PROJECT_URL = "https://github.com/DEVelooper29/BolChaal"


class PublicNominatimGate:
    """One shared gate for all requests in the single backend worker.

    Do not enable the public provider on multiple workers/replicas or in
    overlapping deployments. Use a contracted provider in that case.
    """

    def __init__(self):
        self.lock = asyncio.Lock()
        self.next_request = 0.0
        self.blocked_until = 0.0
        self.cache: OrderedDict[str, tuple[float, list]] = OrderedDict()

    async def search(self, text: str, settings: Settings) -> list:
        key = " ".join(text.casefold().split())
        # Bound waiting during bursts rather than accumulating outbound requests.
        try:
            await asyncio.wait_for(self.lock.acquire(), timeout=2.5)
        except TimeoutError:
            api_error("destination", "nominatim_public_busy")
            return []
        try:
            now = monotonic()
            cached = self.cache.get(key)
            if cached and cached[0] > now:
                self.cache.move_to_end(key)
                return cached[1]
            if cached:
                del self.cache[key]
            if now < self.blocked_until:
                return []
            await asyncio.sleep(max(0.0, self.next_request - now))
            # Never follow redirects or automatically retry public requests.
            try:
                payload = await _request(
                    f"https://{_PUBLIC_HOST}", text, settings,
                    user_agent=f"{settings.nominatim_user_agent} (+{_PROJECT_URL})",
                )
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 403:
                    self.blocked_until = float("inf")
                elif exc.response.status_code == 429:
                    retry_after = exc.response.headers.get("Retry-After", "")
                    delay = int(retry_after) if retry_after.isascii() and retry_after.isdigit() and len(retry_after) <= 9 else 900
                    self.blocked_until = monotonic() + max(900, delay)
                raise
            finally:
                # Space even failed or cancelled requests apart, conservatively
                # from completion, not from the start of the previous request.
                self.next_request = monotonic() + _PUBLIC_INTERVAL
            self.cache[key] = (monotonic() + _PUBLIC_CACHE_TTL, payload)
            self.cache.move_to_end(key)
            while len(self.cache) > _PUBLIC_CACHE_SIZE:
                self.cache.popitem(last=False)
            return payload
        finally:
            self.lock.release()


_public_gate = PublicNominatimGate()


async def _request(base: str, text: str, settings: Settings, *, user_agent: str) -> list:
    async with httpx.AsyncClient(timeout=settings.nominatim_timeout_seconds, follow_redirects=False) as client:
        response = await client.get(
            f"{base}/search",
            params={"q": text, "format": "jsonv2", "addressdetails": 1,
                    "namedetails": 1, "limit": 10, "dedupe": 1},
            headers={"User-Agent": user_agent},
        )
        response.raise_for_status()
        payload = response.json()
    if not isinstance(payload, list):
        raise ValueError("Invalid geocoder response")
    return payload


async def search_nominatim(
    query: str, *, locality: str, settings: Settings,
    excluded_ids: set[str], limit: int = 3,
) -> list[Destination]:
    base = (settings.nominatim_base_url or "").strip().rstrip("/")
    if not base:
        return []
    try:
        parsed = urlsplit(base)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                or parsed.username or parsed.password or parsed.query or parsed.fragment):
            api_error("destination", "nominatim_invalid_provider")
            return []
        # Send only the destination and optional user-specified area, never GPS.
        # The local lexical normalizer joins "bus stop" for matching aliases.
        text = query.replace("busstop", "bus stop")
        if locality and locality.casefold() not in text.casefold():
            text = f"{text}, {locality}"
        if parsed.hostname.rstrip(".").lower() == _PUBLIC_HOST:
            if (not settings.nominatim_allow_public or parsed.scheme != "https"
                    or parsed.port not in (None, 443) or parsed.path not in ("", "/")):
                api_error("destination", "nominatim_public_not_enabled")
                return []
            payload = await _public_gate.search(text, settings)
        else:
            payload = await _request(base, text, settings, user_agent=settings.nominatim_user_agent)
    except (httpx.HTTPError, ValueError):
        api_error("destination", "nominatim_search_failed")
        return []

    result: list[Destination] = []
    seen = set(excluded_ids)
    for row in payload:
        if not isinstance(row, dict):
            continue
        kind = row.get("osm_type")
        osm_id = str(row.get("osm_id", ""))
        if kind not in {"node", "way", "relation"} or not osm_id.isascii() or not osm_id.isdigit():
            continue
        key = f"{kind}:{osm_id}"
        if key in seen:
            continue
        display = row.get("display_name")
        name = row.get("name") or (display.split(",")[0].strip() if isinstance(display, str) else "")
        if not isinstance(name, str) or not name.strip():
            continue
        address = row.get("address")
        address = address if isinstance(address, dict) else {}
        area = next((address.get(k) for k in ("suburb", "neighbourhood", "city", "town", "village")
                     if isinstance(address.get(k), str) and address[k]), None)
        try:
            candidate = Destination(
                id=key, name=name.strip(), latitude=row.get("lat"),
                longitude=row.get("lon"), source="openstreetmap",
                category=row.get("type"), address=display, locality=area,
            )
        except (ValidationError, ValueError, TypeError):
            continue
        result.append(candidate)
        seen.add(key)
        if len(result) >= limit:
            break
    return result
