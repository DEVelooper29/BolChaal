import logging
import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import get_settings
from app.services.destinations import normalize_destination_query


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
        self.result = SimpleNamespace(data=data, error=error)

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def maybe_single(self):
        return self

    def execute(self):
        return self.result


class FakeSupabase:
    def __init__(self, places=None, landmarks=None, error=None) -> None:
        self.places = places or []
        self.landmarks = landmarks or []
        self.error = error
        self.rpc_calls: list[tuple[str, dict[str, object]]] = []

    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        data = self.places if name == "search_places" else self.landmarks
        return FakeQuery(data=data, error=self.error)

    def table(self, _name):
        return FakeQuery(data={"name": "Temple"})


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


def test_command_prefixes_are_removed_from_destination_query() -> None:
    assert normalize_destination_query("Please, take me to City Market!") == "city market"


def test_places_are_preferred_over_landmarks() -> None:
    supabase = FakeSupabase(
        places=[
            {
                "id": "place-1",
                "name": "Clinic",
                "description": "Open daily",
                "latitude": 12.9,
                "longitude": 77.6,
                "landmark_id": None,
                "landmark_relation": None,
            }
        ],
        landmarks=[
            {
                "id": "landmark-1",
                "name": "Temple",
                "category": "temple",
                "latitude": 12.91,
                "longitude": 77.61,
            }
        ],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Clinic"}
    )

    assert response.status_code == 200
    assert [item["name"] for item in response.json()["results"]] == ["Clinic"]
    assert response.json()["source"] == "bolchaal"


def test_relational_query_filters_places_by_matching_landmark() -> None:
    supabase = FakeSupabase(
        places=[
            {"id": "yes", "name": "Shop", "description": None, "latitude": 12.9, "longitude": 77.6, "landmark_id": "temple", "landmark_relation": "near"},
            {"id": "no", "name": "Shop", "description": None, "latitude": 12.8, "longitude": 77.5, "landmark_id": "school", "landmark_relation": "near"},
        ],
        landmarks=[{"id": "temple", "name": "Temple", "category": "temple", "latitude": 12.9, "longitude": 77.6}],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Shop near Temple"}
    )

    assert [item["id"] for item in response.json()["results"]] == ["yes"]
    assert response.json()["results"][0]["landmarkReference"] == "near Temple"
    assert supabase.rpc_calls[0][1]["search_text"] == "shop"
    assert supabase.rpc_calls[1][1]["search_text"] == "temple"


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


def test_supabase_failure_returns_server_error() -> None:
    supabase = FakeSupabase(error=SimpleNamespace(message="rpc unavailable"))

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Market"}
    )

    assert response.status_code == 500
    assert "Supabase search failed" in response.json()["error"]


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
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    get_settings.cache_clear()
    application = create_app()

    with TestClient(application):
        assert application.state.supabase is fake_client

    assert calls == [("https://example.supabase.co", "anon-test-key")]
