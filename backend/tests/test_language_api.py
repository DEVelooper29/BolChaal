import json

import httpx
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import get_settings


def test_understand_returns_navigation_intent(monkeypatch) -> None:
    from app.routers import language
    from app.services.llm import GenerationResult

    async def fake_generate(*_args, **_kwargs):
        return GenerationResult(
            text=json.dumps(
                {
                    "intent": "GET_ROUTE",
                    "destination": "City Market",
                    "locality": "Siddapura, Bengaluru",
                    "language": "English",
                    "clarification": None,
                }
            ),
            provider="groq",
        )

    monkeypatch.setattr(language, "generate_with_fallback", fake_generate)

    response = TestClient(create_app()).post(
        "/api/understand", json={"text": "take me to City Market"}
    )

    assert response.status_code == 200
    assert response.json()["intent"] == "GET_ROUTE"
    assert response.json()["destination"] == "City Market"
    assert response.json()["provider"] == "groq"


def test_unusable_groq_output_falls_back_to_ollama(monkeypatch) -> None:
    from app.services import llm

    monkeypatch.setenv("GROQ_API_KEY", "gsk-test")
    get_settings.cache_clear()
    responses = [
        httpx.Response(200, json={"choices": [{"message": {"content": "not json"}}]}),
        httpx.Response(
            200,
            json={
                "message": {
                    "content": '<think>hidden</think>{"intent":"UNKNOWN"}'
                }
            },
        ),
    ]

    async def send(request: httpx.Request) -> httpx.Response:
        response = responses.pop(0)
        response.request = request
        return response

    result = __import__("asyncio").run(
        llm.generate_with_fallback(
            "system",
            "prompt",
            temperature=0.1,
            validator=lambda text: text.startswith("{"),
            client=httpx.AsyncClient(transport=httpx.MockTransport(send)),
            json_mode=True,
        )
    )

    assert result.provider == "ollama"
    assert result.text == '{"intent":"UNKNOWN"}'


def test_both_generation_providers_failing_returns_gateway_error(monkeypatch) -> None:
    from app.routers import language

    async def fail(*_args, **_kwargs):
        raise RuntimeError("all providers failed")

    monkeypatch.setattr(language, "generate_with_fallback", fail)

    response = TestClient(create_app()).post(
        "/api/understand", json={"text": "where should I go"}
    )

    assert response.status_code == 502
    assert response.json() == {"error": "all providers failed"}


def test_narration_defaults_to_kannada_and_limits_steps(monkeypatch) -> None:
    from app.routers import language
    from app.services.llm import GenerationResult

    captured: dict[str, str] = {}

    async def fake_generate(system, prompt, **_kwargs):
        captured["system"] = system
        captured["prompt"] = prompt
        return GenerationResult(text="ನೇರವಾಗಿ ಹೋಗಿ", provider="ollama")

    monkeypatch.setattr(language, "generate_with_fallback", fake_generate)
    steps = [
        {"instruction": f"Step {index}", "distance": 10, "duration": 2}
        for index in range(7)
    ]

    response = TestClient(create_app()).post(
        "/api/narrate",
        json={
            "language": "Unsupported",
            "destination": "Market",
            "distanceMeters": 500,
            "durationSeconds": 120,
            "steps": steps,
            "landmarks": [],
        },
    )

    assert response.status_code == 200
    assert response.json() == {"text": "ನೇರವಾಗಿ ಹೋಗಿ", "provider": "ollama"}
    assert "Respond only in Kannada" in captured["system"]
    prompt = json.loads(captured["prompt"])
    assert len(prompt["steps"]) == 5
    assert prompt["steps"][-1]["instruction"] == "Step 4"


def test_narration_accepts_gujarati_and_uses_it_in_prompt(monkeypatch) -> None:
    from app.routers import language
    from app.services.llm import GenerationResult

    captured: dict[str, str] = {}

    async def fake_generate(system, prompt, **_kwargs):
        captured["system"] = system
        return GenerationResult(text="ડાબે વળો", provider="ollama")

    monkeypatch.setattr(language, "generate_with_fallback", fake_generate)
    response = TestClient(create_app()).post(
        "/api/narrate",
        json={"language": "Gujarati", "destination": "Cubbon Park"},
    )

    assert response.status_code == 200
    assert response.json()["text"] == "ડાબે વળો"
    assert "Respond only in Gujarati" in captured["system"]


def test_narration_accepts_legacy_route_payload_shapes(monkeypatch) -> None:
    from app.routers import language
    from app.services.llm import GenerationResult

    async def fake_generate(*_args, **_kwargs):
        return GenerationResult(text="Continue", provider="ollama")

    monkeypatch.setattr(language, "generate_with_fallback", fake_generate)
    response = TestClient(create_app()).post(
        "/api/narrate",
        json={
            "steps": [{"instruction": "Turn left", "distance": 10, "duration": 2}],
            "landmarks": [{
                "name": "Temple",
                "category": "place_of_worship",
                "distanceAlongRoute": 5,
                "side": "near route",
            }],
        },
    )
    assert response.status_code == 200
