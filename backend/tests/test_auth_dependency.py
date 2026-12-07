import httpx
import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from types import SimpleNamespace
from pydantic import SecretStr
from uuid import UUID

from app import auth


@pytest.mark.asyncio
@pytest.mark.parametrize("status,payload,expected", [
    (200, {"id": "b12ded38-477d-463b-980a-a01f231655da", "role": "authenticated"}, None),
    (200, {"id": "b12ded38-477d-463b-980a-a01f231655da", "role": "authenticated", "is_anonymous": True}, 401),
    (401, {}, 401), (500, {}, 503),
])
async def test_verified_identity(monkeypatch, status, payload, expected):
    monkeypatch.setattr(auth, "get_settings", lambda: SimpleNamespace(
        supabase_url="https://example.supabase.co", supabase_publishable_key=SecretStr("public"), supabase_anon_key=None))
    async def handler(request):
        assert request.url.path == "/auth/v1/user"
        assert request.headers["authorization"] == "Bearer test"
        return httpx.Response(status, json=payload)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(http=client)))
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="test")
        if expected:
            with pytest.raises(HTTPException) as exc:
                await auth.require_user(request, credentials)
            assert exc.value.status_code == expected
        else:
            assert (await auth.require_user(request, credentials)).id == UUID(payload["id"])


@pytest.mark.asyncio
async def test_missing_credentials():
    with pytest.raises(HTTPException) as exc:
        await auth.require_user(None, None)
    assert exc.value.status_code == 401
