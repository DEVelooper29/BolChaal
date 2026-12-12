"""Verify supplied credentials before opening an agent session."""
from uuid import UUID

import httpx
from fastapi import HTTPException


async def verify_user(http, settings, authorization):
    if authorization is None:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Invalid authorization.", headers={"WWW-Authenticate": "Bearer"})
    key = settings.supabase_publishable_key
    if not settings.supabase_url or not key:
        raise HTTPException(503, "Authentication is not configured.")
    try:
        response = await http.get(
            settings.supabase_url.rstrip("/") + "/auth/v1/user",
            headers={"apikey": key.get_secret_value(), "Authorization": authorization},
            timeout=8,
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Authentication is temporarily unavailable.") from None
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Invalid or expired session.", headers={"WWW-Authenticate": "Bearer"})
    if response.status_code != 200:
        raise HTTPException(503, "Authentication is temporarily unavailable.")
    try:
        user = response.json()
        if user.get("role") != "authenticated" or user.get("is_anonymous"):
            raise ValueError
        return str(UUID(user["id"]))
    except (TypeError, ValueError, KeyError, AttributeError):
        raise HTTPException(401, "Invalid user identity.") from None
