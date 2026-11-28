import logging
import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import get_settings
from app.services.destinations import (
    _rank_matches,
    normalize_destination_query,
)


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


def test_rank_matches_allows_a_medium_confidence_landmark_as_relationship_context() -> None:
    ranked = _rank_matches(
        [{"id": "bus-stop", "match_score": 0.75}],
        single_min_score=0.72,
    )

    assert [item["id"] for item in ranked] == ["bus-stop"]


def test_relationship_query_can_match_a_shop_using_a_fuzzy_landmark() -> None:
    supabase = FakeSupabase(
        places=[
            {
                "id": "shop",
                "name": "Medical Shop",
                "description": None,
                "latitude": 12.9,
                "longitude": 77.6,
                "landmark_id": "bus-stop",
                "landmark_relation": "opposite",
                "match_score": 0.80,
            }
        ],
        landmarks=[
            {
                "id": "bus-stop",
                "name": "Siddapura Bus Stop",
                "category": "bus_stop",
                "latitude": 12.9,
                "longitude": 77.6,
                "match_score": 0.76,
            }
        ],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination",
        params={"q": "Medical Shop opposite to Siddharpura bus stop"},
    )

    assert response.status_code == 200
    assert [item["name"] for item in response.json()["results"]] == ["Medical Shop"]


def test_places_and_landmarks_are_compared_by_score() -> None:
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
                "match_score": 0.72,
            }
        ],
        landmarks=[
            {
                "id": "landmark-1",
                "name": "Temple",
                "category": "temple",
                "latitude": 12.91,
                "longitude": 77.61,
                "match_score": 0.96,
            }
        ],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Siddapura Temple"}
    )

    assert response.status_code == 200
    assert [item["name"] for item in response.json()["results"]] == ["Temple"]
    assert response.json()["source"] == "bolchaal"


def test_relationship_query_requires_a_verified_landmark_association() -> None:
    supabase = FakeSupabase(
        places=[
            {
                "id": "unrelated-shop",
                "name": "Shop",
                "description": None,
                "latitude": 12.9,
                "longitude": 77.6,
                "landmark_id": "different-landmark",
                "landmark_relation": "near",
                "match_score": 0.95,
            }
        ],
        landmarks=[
            {
                "id": "requested-landmark",
                "name": "Temple",
                "category": "temple",
                "latitude": 12.9,
                "longitude": 77.6,
                "match_score": 0.95,
            }
        ],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Shop near Temple"}
    )

    assert response.status_code == 200
    assert response.json()["source"] == "openstreetmap"
    assert response.json()["results"] == []


def test_relational_query_returns_only_places_linked_to_the_matched_landmark() -> None:
    supabase = FakeSupabase(
        places=[
            {
                "id": "yes",
                "name": "Shop",
                "description": None,
                "latitude": 12.9,
                "longitude": 77.6,
                "landmark_id": "temple",
                "landmark_relation": "near",
                "match_score": 0.95,
            },
            {
                "id": "no",
                "name": "Shop",
                "description": None,
                "latitude": 12.8,
                "longitude": 77.5,
                "landmark_id": "school",
                "landmark_relation": "near",
                "match_score": 0.94,
            },
        ],
        landmarks=[
            {
                "id": "temple",
                "name": "Temple",
                "category": "temple",
                "latitude": 12.9,
                "longitude": 77.6,
                "match_score": 0.98,
            }
        ],
    )

    response = client_with(supabase=supabase).get(
        "/api/destination", params={"q": "Shop near Temple"}
    )

    assert [item["id"] for item in response.json()["results"]] == ["yes"]
    assert response.json()["results"][0]["landmarkReference"] == "near Temple"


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
}
