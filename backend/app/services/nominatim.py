"""Optional Nominatim-compatible geocoder for explicit destination searches.

Use a self-hosted or contracted provider, not the shared OSMF public endpoint.
"""
from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from ..logging import api_error
from ..models import Destination
from ..settings import Settings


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
                or parsed.hostname.rstrip(".").lower() == "nominatim.openstreetmap.org"
                or parsed.query or parsed.fragment):
            api_error("destination", "nominatim_invalid_provider")
            return []
        # Send only the destination and optional user-specified area, never GPS.
        # The local lexical normalizer joins "bus stop" for matching aliases.
        text = query.replace("busstop", "bus stop")
        if locality and locality.casefold() not in text.casefold():
            text = f"{text}, {locality}"
        async with httpx.AsyncClient(timeout=settings.nominatim_timeout_seconds) as client:
            response = await client.get(
                f"{base}/search",
                params={"q": text, "format": "jsonv2", "addressdetails": 1,
                        "namedetails": 1, "limit": 10, "dedupe": 1},
                headers={"User-Agent": settings.nominatim_user_agent},
            )
            response.raise_for_status()
            payload = response.json()
        if not isinstance(payload, list):
            raise ValueError("Invalid geocoder response")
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
