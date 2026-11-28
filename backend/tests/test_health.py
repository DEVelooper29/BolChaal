from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings


def test_health_returns_ok() -> None:
    client = TestClient(create_app())

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_health_does_not_require_external_configuration(monkeypatch) -> None:
    for name in ("GROQ_API_KEY", "SUPABASE_URL", "SUPABASE_ANON_KEY"):
        monkeypatch.delenv(name, raising=False)

    client = TestClient(create_app())

    assert client.get("/health").json() == {"status": "ok"}


def test_settings_do_not_expose_secrets_in_repr() -> None:
    settings = Settings(
        groq_api_key="gsk-top-secret",
        supabase_anon_key="supabase-top-secret",
    )

    rendered = repr(settings)

    assert "gsk-top-secret" not in rendered
    assert "supabase-top-secret" not in rendered
    assert "**********" in rendered
