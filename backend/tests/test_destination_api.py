import logging
import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import get_settings
from app.services.destinations import _rank_matches, normalize_destination_query


class FakeResponse:
    def __init__(self, status_code=200, payload=None) -> None:
        self.status_code = status_code
        self.payload = payload
        self.is_success = 200 <= status_code < 300

    def json(self):
        return self.payload


class FakeHTTP:
    def __init__(self, response: FakeResponse) -> None:
        self.response = response
        self.calls: list[dict[str, object]] = []

    async def get(self, url, **kwargs):
        self.calls.append({"url": url, **kwargs})
        return self.response


class FakeQuery:
    def __init__(self, data=None, error=None) -> None:
        self.data = data
        self.error = error

    def execute(self):
        if self.error is not None:
            raise RuntimeError("simulated Supabase RPC failure")
        # Mirror the current Supabase Python client's successful response shape:
        # .data is available, while .error is not.
        return SimpleNamespace(data=self.data)


class FakeSupabase:
    def __init__(self, places=None, error=None) -> None:
        self.places = places or []
        self.error = error
        self.rpc_calls: list[tuple[str, dict[str, object]]] = []

    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        return FakeQuery(data=self.places, error=self.error)


class CurrentSdkSupabase(FakeSupabase):
    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        rows = self.places

        class CurrentSdkQuery:
            def execute(self):
                return SimpleNamespace(data=rows)

        return CurrentSdkQuery()


def client_with(http=None, supabase=None) -> TestClient:
    app = create_app()
    app.state.http = http or FakeHTTP(FakeResponse(payload=[]))
    app.state.supabase = supabase
    return TestClient(app)


def test_missing_and_empty_destination_queries_are_rejected() -> None:
    client = client_with()

    missing = client.get("/api/destination")
    empty = client.get("/api/destination", params={"q": "please go to"})

    assert missing.status_code == 400
    assert missing.json() == {"error": "Destination query is required."}
    assert empty.status_code == 400
    assert empty.json() == {"error": "Please say the destination name."}


def test_command_prefixes_and_common_variants_are_normalized() -> None:
    assert normalize_destination_query(
        "Please, take me to Shri Aai Mathaji Bus Stop!"
    ) == "sri aai mathaji busstop"
    assert normalize_destination_query(
        "Can you take me to City Market?"
    ) == "city market"
    assert normalize_destination_query(
        "Please take me to the Siddharpura bus stand"
    ) == "siddharpura busstop"
    assert normalize_destination_query(
        "Show me Shree Hanuman Temple"
    ) == "sri hanuman temple"
    assert normalize_destination_query("me to cubban park") == "cubban park"
    assert normalize_destination_query("to cubbon park") == "cubbon park"


def test_rank_matches_selects_a_clear_high_confidence_winner() -> None:
    ranked = _rank_matches([
        {"id": "weaker", "match_score": 0.71},
        {"id": "winner", "match_score": 0.96},
        {"id": "also-weak", "match_score": 0.64},
    ])

    assert [item["id"] for item in ranked] == ["winner"]


def test_rank_matches_keeps_close_candidates_for_clarification() -> None:
    ranked = _rank_matches([
        {"id": "first", "match_score": 0.84},
        {"id": "second", "match_score": 0.81},
        {"id": "unrelated", "match_score": 0.60},
    ])

    assert [item["id"] for item in ranked] == ["first", "second"]


def test_rank_matches_discards_low_confidence_candidates() -> None:
    assert _rank_matches([
        {"id": "weak", "match_score": 0.49},
        {"id": "also-weak", "match_score": 0.55},
    ]) == []


def test_rank_matches_does_not_auto_select_a_mediocre_single_match() -> None:
    assert _rank_matches([
        {"id": "possible-but-uncertain", "match_score": 0.76},
    ]) == []


def test_rank_matches_auto_selects_a_high_confidence_single_match() -> None:
    ranked = _rank_matches([
        {"id": "exact", "match_score": 0.99},
    ])

    assert [item["id"] for item in ranked] == ["exact"]



def test_partial_voice_prefix_uses_local_place_match_without_external_fallback() -> None:
    http = FakeHTTP(FakeResponse(payload=[]))
    supabase = FakeSupabase(
        places=[
            {
                "id": "cubbon-park",
                "name": "Cubbon Park",
                "category": "park",
                "description": "Demo long-route destination",
                "latitude": 12.97417,
                "longitude": 77.59342,
                "landmark_relevance": 1.0,
                "match_score": 0.93,
                "match_type": "fuzzy_name",
            }
        ]
    )

    response = client_with(http=http, supabase=supabase).get(
        "/api/destination", params={"q": "me to cubban park"}
    )

    assert response.status_code == 200
    assert response.json()["source"] == "bolchaal"
    assert response.json()["results"][0]["name"] == "Cubbon Park"
    assert supabase.rpc_calls[0][1]["search_text"] == "cubban park"
    assert http.calls == []

def test_destination_uses_only_the_unified_places_rpc() -> None:
    supabase = FakeSupabase(
        places=[
            {
                "id": "place-1",
                "name": "Siddapura Bus Stop",
                "category": "bus_stop",
                "description": "Demo stop",
                "latitude": 12.956,
                "longitude": 77.7272,
                "landmark_relevance": 1.0,
                "match_score": 0.99,
                "match_type": "exact_name",
            }
        ]
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Siddapura Bus Stop"}
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["source"] == "bolchaal"
    assert payload["results"][0]["name"] == "Siddapura Bus Stop"
    assert payload["results"][0]["category"] == "bus_stop"
    assert payload["results"][0]["address"] == "Demo stop"
    assert "landmarkReference" not in payload["results"][0]
    assert len(supabase.rpc_calls) == 1
    assert supabase.rpc_calls[0][0] == "search_places"
    assert supabase.rpc_calls[0][1]["search_text"] == "siddapura busstop"


def test_destination_supports_current_supabase_response_without_error_field() -> None:
    supabase = CurrentSdkSupabase(
        places=[{
            "id": "place-1",
            "name": "Siddapura Bus Stop",
            "category": "bus_stop",
            "description": "Demo stop",
            "latitude": 12.956,
            "longitude": 77.7272,
            "match_score": 0.99,
        }]
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Siddapura Bus Stop"}
    )

    assert response.status_code == 200
    assert response.json()["results"][0]["name"] == "Siddapura Bus Stop"


def test_query_with_spoken_location_context_is_sent_as_one_search() -> None:
    supabase = FakeSupabase()
    response = client_with(supabase=supabase).get(
        "/api/destination",
        params={"q": "Medical Shop opposite to Siddharpura bus stop"},
    )

    assert response.status_code == 200
    assert len(supabase.rpc_calls) == 1
    assert supabase.rpc_calls[0][1]["search_text"] == (
        "medical shop opposite to siddharpura busstop"
    )


def test_unconfigured_supabase_falls_back_to_nominatim() -> None:
    http = FakeHTTP(
        FakeResponse(
            payload=[
                {
                    "place_id": 7,
                    "name": "Market",
                    "lat": "12.90",
                    "lon": "77.60",
                    "type": "retail",
                    "display_name": "Market, Bengaluru",
                }
            ]
        )
    )

    response = client_with(http=http).get(
        "/api/destination", params={"q": "Market"}
    )

    assert response.status_code == 200
    assert response.json()["source"] == "openstreetmap"
    assert response.json()["results"][0]["id"] == "osm-7"
    assert http.calls[0]["params"]["q"] == "market, Siddapura, Bengaluru, India"
    assert http.calls[0]["params"]["limit"] == "5"


def test_no_confident_database_match_falls_back_to_nominatim() -> None:
    http = FakeHTTP(FakeResponse(payload=[]))
    supabase = FakeSupabase(
        places=[
            {
                "id": "maybe",
                "name": "Market",
                "latitude": 12.9,
                "longitude": 77.6,
                "match_score": 0.76,
            }
        ]
    )

    response = client_with(http=http, supabase=supabase).get(
        "/api/destination", params={"q": "Market"}
    )

    assert response.status_code == 200
    assert response.json()["source"] == "openstreetmap"


def test_supabase_failure_returns_server_error() -> None:
    supabase = FakeSupabase(error=SimpleNamespace(message="rpc unavailable"))

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Market"}
    )

    assert response.status_code == 500
    assert "unified places schema" in response.json()["error"]


def test_invalid_nominatim_response_returns_gateway_error() -> None:
    response = client_with(http=FakeHTTP(FakeResponse(payload={"bad": "shape"}))).get(
        "/api/destination", params={"q": "Market"}
    )

    assert response.status_code == 502
    assert response.json() == {
        "error": "External place search returned an invalid response."
    }


def test_destination_name_is_not_logged(caplog) -> None:
    private_query = "Private Family Clinic"

    with caplog.at_level(logging.INFO):
        response = client_with().get("/api/destination", params={"q": private_query})

    assert response.status_code == 200
    assert private_query not in caplog.text
    assert private_query.lower() not in caplog.text


def test_lifespan_configures_supabase_client(monkeypatch) -> None:
    fake_client = object()
    calls: list[tuple[str, str]] = []

    def create_client(url: str, key: str):
        calls.append((url, key))
        return fake_client

    monkeypatch.setitem(sys.modules, "supabase", SimpleNamespace(create_client=create_client))
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-test-key")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    get_settings.cache_clear()
    application = create_app()

    with TestClient(application):
        assert application.state.supabase is fake_client

    assert calls == [("https://example.supabase.co", "anon-test-key")]


def test_lifespan_uses_secret_key_for_a_separate_landmark_client(monkeypatch) -> None:
    clients = [object(), object()]
    calls: list[tuple[str, str]] = []

    def create_client(url: str, key: str):
        calls.append((url, key))
        return clients[len(calls) - 1]

    monkeypatch.setitem(sys.modules, "supabase", SimpleNamespace(create_client=create_client))
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-test-key")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "secret-test-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "legacy-test-key")
    monkeypatch.setenv("GROQ_API_KEY", "")
    get_settings.cache_clear()
    application = create_app()

    with TestClient(application):
        assert application.state.supabase is clients[0]
        assert application.state.landmark_supabase is clients[1]

    assert calls == [
        ("https://example.supabase.co", "anon-test-key"),
        ("https://example.supabase.co", "secret-test-key"),
    ]
