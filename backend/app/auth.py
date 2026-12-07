"""Verify Supabase identities remotely. Fail closed if auth is unavailable."""
from dataclasses import dataclass
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .settings import get_settings

bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    id: UUID


async def require_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(401, "Authentication required.", headers={"WWW-Authenticate": "Bearer"})
    settings = get_settings()
    key = settings.supabase_publishable_key or settings.supabase_anon_key
    if not settings.supabase_url or not key:
        raise HTTPException(503, "Authentication is not configured.")
    try:
        response = await request.app.state.http.get(
            settings.supabase_url.rstrip("/") + "/auth/v1/user",
            headers={"apikey": key.get_secret_value(), "Authorization": "Bearer " + credentials.credentials},
            timeout=8.0,
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Authentication is temporarily unavailable.") from None
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Invalid or expired session.", headers={"WWW-Authenticate": "Bearer"})
    if response.status_code != 200:
        raise HTTPException(503, "Authentication is temporarily unavailable.")
    try:
        user = response.json()
        if user.get("role") != "authenticated" or user.get("is_anonymous", False):
            raise ValueError("Non-recoverable or invalid identity")
        return AuthenticatedUser(UUID(user["id"]))
    except (ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(401, "Invalid user identity.") from None
