import logging
import sys
from types import SimpleNamespace
from uuid import UUID

from fastapi.testclient import TestClient

from app.auth import AuthenticatedUser, require_user
from app.routers import navigation
from app.main import create_app
from app.settings import get_settings
from app.services.destinations import _rank_matches, normalize_destination_query


class FakeLandmarkQuery:
    def __init__(self, rows, calls, error=None):
        self.rows, self.calls, self.error = rows, calls, error

    def select(self, fields):
        self.calls.append(("select", fields)); return self

    def or_(self, expression):
        self.calls.append(("or", expression)); return self

    def eq(self, column, value):
        self.calls.append(("eq", column, value)); return self

    def neq(self, column, value):
        self.calls.append(("neq", column, value)); return self

    def order(self, column):
        return self

    def range(self, start, end):
        self.rows = self.rows[start:end + 1]
        return self

    def limit(self, value):
        self.calls.append(("limit", value)); return self

    def execute(self):
        if self.error:
            raise RuntimeError("simulated landmark lookup failure")
        return SimpleNamespace(data=self.rows)


class FakeLandmarkSupabase:
    def __init__(self, rows=None, error=None):
        self.rows, self.error = rows or [], error
        self.table_names, self.calls = [], []

    def table(self, name):
        self.table_names.append(name)
        return FakeLandmarkQuery(self.rows, self.calls, self.error)

    def rpc(self, name, params):
        raise AssertionError("destination search must not call a places RPC")


def landmark(osm_id, name="SAP ITPL", aliases=None, category="office", **extra):
    return {
        "osm_id": osm_id, "osm_type": "node", "name": name,
        "aliases": aliases or [], "category": category,
        "latitude": 12.985, "longitude": 77.737,
        "source": "openstreetmap", **extra,
    }


def client_with(landmark_supabase=None):
    app = create_app()
    app.state.landmark_supabase = landmark_supabase
    return TestClient(app)


def test_missing_and_empty_destination_queries_are_rejected():
    client = client_with()
    assert client.get("/api/destination").status_code == 400
    assert client.get("/api/destination", params={"q": "please go to"}).status_code == 400


def test_command_prefixes_and_common_variants_are_normalized():
    assert normalize_destination_query("Please, take me to Shri Aai Mathaji Bus Stop!") == "sri aai mathaji busstop"
    assert normalize_destination_query("Can you take me to City Market?") == "city market"
    assert normalize_destination_query("me to cubban park") == "cubban park"
    assert normalize_destination_query("I want to go to Siddhapura bus stop") == "siddhapura busstop"
    assert normalize_destination_query("Siddhapura bustop") == "siddhapura busstop"


def test_siddhapura_bustop_spelling_matches_siddapura_bus_stop():
    supabase = FakeLandmarkSupabase([
        landmark(
            302,
            name="Siddapura Bus Stop",
            aliases=["Siddapura Bus Stand", "Siddharpura Bus Stop"],
            category="bus_stop",
        ),
    ])
    response = client_with(supabase).get(
        "/api/destination", params={"q": "Siddhapura bustop"}
    )
    assert response.status_code == 200
    assert response.json()["results"][0]["name"] == "Siddapura Bus Stop"


def test_rank_matches_selects_clear_winner_and_keeps_close_candidates():
    assert [row["id"] for row in _rank_matches([
        {"id": "weak", "match_score": 0.71}, {"id": "winner", "match_score": 0.96},
    ])] == ["winner"]
    assert [row["id"] for row in _rank_matches([
        {"id": "first", "match_score": 0.84}, {"id": "second", "match_score": 0.81},
    ])] == ["first", "second"]


def test_sap_itpl_is_found_only_from_landmarks_and_duplicate_osm_objects_are_collapsed():
    supabase = FakeLandmarkSupabase([
        landmark(101, osm_type="way"), landmark(100, osm_type="node"),
        landmark(102, name="Saphire Handicrafts Emporium"),
    ])
    response = client_with(supabase).get("/api/destination", params={"q": "SAP ITPL"})
    assert response.status_code == 200
    payload = response.json()
    assert payload["source"] == "landmarks"
    assert payload["results"] == [{
        "id": "node:100", "name": "SAP ITPL", "latitude": 12.985,
        "longitude": 77.737, "source": "bolchaal", "category": "office",
    }]
    assert supabase.table_names and set(supabase.table_names) == {"landmarks"}


def test_landmark_alias_can_be_used_as_destination():
    supabase = FakeLandmarkSupabase([
        landmark(200, name="International Tech Park Bangalore", aliases=["ITPL", "SAP ITPL"]),
    ])
    response = client_with(supabase).get("/api/destination", params={"q": "SAP ITPL"})
    assert response.status_code == 200
    assert response.json()["results"][0]["name"] == "International Tech Park Bangalore"
    assert ("neq", "aliases", "{}") in supabase.calls


def test_destination_exposes_local_area_from_osm_tags_for_conversation():
    supabase = FakeLandmarkSupabase([
        landmark(201, name="Phoenix Mall", category="mall", osm_tags={
            "addr:suburb": "Mahadevapura", "addr:street": "Whitefield Main Road",
        }),
    ])
    response = client_with(supabase).get("/api/destination", params={"q": "Phoenix Mall"})
    assert response.status_code == 200
    place = response.json()["results"][0]
    assert place["locality"] == "Mahadevapura"
    assert place["address"] == "Whitefield Main Road"


def test_no_landmark_match_returns_empty_without_external_search():
    response = client_with(FakeLandmarkSupabase([])).get(
        "/api/destination", params={"q": "Unknown Place"}
    )
    assert response.status_code == 200
    assert response.json() == {"results": [], "source": "landmarks"}


def test_unconfigured_landmark_database_returns_service_error():
    response = client_with(None).get("/api/destination", params={"q": "SAP ITPL"})
    assert response.status_code == 503
    assert "API credentials for SUPABASE_URL" in response.json()["error"]
    assert "SUPABASE_SECRET_KEY" in response.json()["error"]


def test_landmark_query_failure_returns_server_error():
    response = client_with(FakeLandmarkSupabase(error=True)).get(
        "/api/destination", params={"q": "SAP ITPL"}
    )
    assert response.status_code == 500
    assert "Landmark search failed" in response.json()["error"]


def test_destination_name_is_not_logged(caplog):
    private_query = "Private Family Clinic"
    with caplog.at_level(logging.INFO):
        response = client_with(FakeLandmarkSupabase([])).get(
            "/api/destination", params={"q": private_query}
        )
    assert response.status_code == 200
    assert private_query not in caplog.text
    assert private_query.lower() not in caplog.text


def test_lifespan_configures_only_the_privileged_landmark_client(monkeypatch):
    landmark, calls = object(), []

    def create_client(url, key):
        calls.append((url, key))
        return landmark

    monkeypatch.setitem(sys.modules, "supabase", SimpleNamespace(create_client=create_client))
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-test-key")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "secret-test-key")
    # An explicit empty value overrides any developer-local .env entry.
    monkeypatch.setenv("GROQ_API_KEY", "")
    get_settings.cache_clear()
    application = create_app()
    with TestClient(application):
        assert application.state.landmark_supabase is landmark
        assert not hasattr(application.state, "supabase")
    assert calls == [("https://example.supabase.co", "secret-test-key")]


def test_agent_search_uses_same_ranked_candidates_as_destination():
    supabase = FakeLandmarkSupabase([
        landmark(1, name="Pine Park North", aliases=["Pine Park"]),
        landmark(2, name="Pine Park South", aliases=["Pine Park"]),
        landmark(3, name="Pine Park West", aliases=["Pine Park"]),
        landmark(4, name="Pine Park East", aliases=["Pine Park"]),
        landmark(5, name="Unrelated Shopping Centre"),
    ])
    client = client_with(supabase)
    for query, count in [("take me to Pine Park", 3), ("Pine Park East", 2), ("Unrelated Shopping Centre", 1), ("Zzz Unknown Destination", 0)]:
        old = client.get("/api/destination", params={"q": query})
        agent = client.get("/api/places/search", params={"q": query})
        assert old.status_code == agent.status_code == 200
        matches = agent.json()["results"]
        assert agent.json()["count"] == len(matches) == count
        assert [row["id"] for row in matches] == [row["id"] for row in old.json()["results"]]
        assert all(row["matchScore"] >= 0.62 for row in matches)
    assert set(supabase.table_names) == {"landmarks"}


def test_generic_category_returns_choices_instead_of_shortest_name_winner():
    supabase = FakeLandmarkSupabase([
        landmark(1, name="CSK Mall", category="mall", latitude=12.95),
        landmark(2, name="Phoenix Marketcity", category="mall", latitude=12.901),
        landmark(3, name="Brookfield Mall", category="mall", latitude=12.91),
        landmark(4, name="Nexus Whitefield", category="mall", latitude=13.1),
    ])
    response = client_with(supabase).get("/api/places/search", params={
        "q": "take me to a mall", "latitude": 12.9, "longitude": 77.737,
    })
    assert response.status_code == 200
    payload = response.json()
    assert [row["name"] for row in payload["results"]] == [
        "Phoenix Marketcity", "Brookfield Mall", "CSK Mall",
    ]
    assert all(row["matchScore"] == 1 for row in payload["results"])
    assert ("eq", "category", "mall") in supabase.calls


def test_named_place_containing_category_still_uses_name_matching():
    supabase = FakeLandmarkSupabase([
        landmark(1, name="CSK Mall", category="mall"),
        landmark(2, name="Brookfield Mall", category="mall"),
    ])
    response = client_with(supabase).get("/api/places/search", params={"q": "CSK Mall"})
    assert response.status_code == 200
    assert [row["name"] for row in response.json()["results"]] == ["CSK Mall"]
    assert not any(call[:2] == ("eq", "category") for call in supabase.calls)


def test_speech_split_misspelling_matches_compound_destination_name():
    supabase = FakeLandmarkSupabase([
        landmark(1, name="Brookfield Mall", category="mall"),
        landmark(2, name="Unrelated Mall", category="mall"),
    ])
    response = client_with(supabase).get(
        "/api/places/search", params={"q": "brookesd field mall"}
    )
    assert response.status_code == 200
    assert [row["name"] for row in response.json()["results"]] == ["Brookfield Mall"]
    assert response.json()["results"][0]["matchScore"] > 0.84


def test_nearest_category_uses_coordinates_across_all_pages():
    rows = [landmark(i, name=f"Hospital {i}", category="hospital") for i in range(501)]
    rows[-1]["latitude"] = 12.901
    client = client_with(FakeLandmarkSupabase(rows))
    params = {"q": "nearest hospital", "latitude": 12.9, "longitude": 77.737}
    result = client.get("/api/places/search", params=params)
    assert result.status_code == 200
    assert [(p["id"], p["matchType"]) for p in result.json()["results"]] == [
        ("node:500", "nearest_category")
    ]
    assert client.get("/api/places/search", params={"q": "closest hospital"}).status_code == 400


def test_category_continuation_excludes_previously_shown_osm_ids():
    supabase = FakeLandmarkSupabase([
        landmark(1, name="First Mall", category="mall", latitude=12.901),
        landmark(2, name="Second Mall", category="mall", latitude=12.902),
        landmark(3, name="Third Mall", category="mall", latitude=12.903),
        landmark(4, name="Fourth Mall", category="mall", latitude=12.904),
    ])
    response = client_with(supabase).get("/api/places/search", params=[
        ("q", "mall"), ("latitude", "12.9"), ("longitude", "77.737"),
        ("exclude", "node:1"), ("exclude", "node:2"), ("exclude", "node:3"),
    ])
    assert response.status_code == 200
    assert [row["id"] for row in response.json()["results"]] == ["node:4"]
    assert response.json()["results"][0]["matchType"] == "category"


def test_agent_endpoints_report_missing_privileged_client():
    client = client_with()
    position = {"latitude": 12.9, "longitude": 77.6}
    assert client.get("/api/places/search", params={"q": "park"}).status_code == 503
    assert client.post("/api/places/discover", json=position).status_code == 503
    assert client.post("/api/places/nearby-landmarks", json={"candidateIds": ["node:1"]}).status_code == 503
    response = client.post("/api/routes/landmarks", json={
        "geometry": [position, {"latitude": 12.91, "longitude": 77.6}],
        "distanceMeters": 1100, "steps": [],
    })
    assert response.status_code == 503
    assert "SUPABASE_SECRET_KEY" in response.json()["error"]
    assert client.get("/api/places/search", params={"q": "park", "source": "external"}).status_code == 400

def test_landmark_onboarding_search_reuses_alias_aware_destination_search():
    supabase = FakeLandmarkSupabase([
        landmark(501, name="Brookfield Mall", aliases=["Brookefield Mall"], category="mall"),
        landmark(502, name="Brookefield Hospital", category="hospital"),
    ])
    app = create_app()
    app.state.landmark_supabase = supabase
    app.dependency_overrides[require_user] = lambda: AuthenticatedUser(
        UUID("00000000-0000-0000-0000-000000000001")
    )

    response = TestClient(app).get(
        "/api/landmark-preferences/search",
        params={"q": "Brookefield Mall"},
    )

    assert response.status_code == 200
    results = response.json()["results"]
    assert [item["id"] for item in results] == ["node:501"]
    assert results[0]["name"] == "Brookfield Mall"
    assert set(supabase.table_names) == {"landmarks"}


class FakeRpcQuery:
    def __init__(self, calls, name, params):
        self.calls, self.name, self.params = calls, name, params

    def execute(self):
        self.calls.append((self.name, self.params))
        return SimpleNamespace(data=None, error=None)


class FakeOnboardingSupabase(FakeLandmarkSupabase):
    def rpc(self, name, params):
        return FakeRpcQuery(self.calls, name, params)


def test_name_only_onboarding_uses_top_ranked_matches_and_silently_drops_missing(monkeypatch):
    supabase = FakeOnboardingSupabase()
    app = create_app()
    app.state.landmark_supabase = supabase
    app.dependency_overrides[require_user] = lambda: AuthenticatedUser(
        UUID("00000000-0000-0000-0000-000000000001")
    )
    ranked = {
        "First familiar place": [SimpleNamespace(id="node:11") , SimpleNamespace(id="node:12")],
        "Second familiar place": [SimpleNamespace(id="node:11")],
        "Unlisted place": [],
    }
    seen_queries = []

    async def fake_search(query, **_kwargs):
        seen_queries.append(query)
        result = next((items for name, items in ranked.items()
                       if normalize_destination_query(name) == query), [])
        return SimpleNamespace(results=result)

    monkeypatch.setattr(navigation, "search_destinations", fake_search)
    response = TestClient(app).post("/api/landmark-preferences/onboarding", json={
        "landmarkNames": [
            "First familiar place",
            "Second familiar place",
            "Unlisted place",
        ],
    })

    assert response.status_code == 200
    assert response.json() == {
        "completed": True,
        "matchedCount": 1,
        "landmarkIds": ["node:11"],
    }
    assert len(seen_queries) == 3
    assert ("save_user_landmark_preferences", {
        "p_user_id": "00000000-0000-0000-0000-000000000001",
        "p_landmark_ids": [{"osmType": "node", "osmId": 11}],
    }) in supabase.calls
    assert ("refresh_landmark_global_relevance", {
        "p_osm_type": "node", "p_osm_id": 11,
    }) in supabase.calls


def test_name_only_onboarding_completes_even_when_no_names_match(monkeypatch):
    supabase = FakeOnboardingSupabase()
    app = create_app()
    app.state.landmark_supabase = supabase
    app.dependency_overrides[require_user] = lambda: AuthenticatedUser(
        UUID("00000000-0000-0000-0000-000000000001")
    )

    async def no_match(_query, **_kwargs):
        return SimpleNamespace(results=[])

    monkeypatch.setattr(navigation, "search_destinations", no_match)
    response = TestClient(app).post("/api/landmark-preferences/onboarding", json={
        "landmarkNames": ["Unknown one", "Unknown two", "Unknown three"],
    })

    assert response.status_code == 200
    assert response.json()["completed"] is True
    assert response.json()["matchedCount"] == 0
    assert response.json()["landmarkIds"] == []
    assert ("save_user_landmark_preferences", {
        "p_user_id": "00000000-0000-0000-0000-000000000001",
        "p_landmark_ids": [],
    }) in supabase.calls
    assert not any(name == "refresh_landmark_global_relevance" for name, _ in supabase.calls)


def test_nominatim_fallback_is_local_first_and_unscored():
    import respx

    external = {
        "osm_type": "way", "osm_id": 321, "name": "Cubbon Park",
        "lat": "12.976", "lon": "77.592", "type": "park",
        "display_name": "Cubbon Park, Bengaluru, India",
        "address": {"city": "Bengaluru"},
    }
    client = client_with(FakeLandmarkSupabase([]))
    client.app.state.settings = client.app.state.settings.model_copy(
        update={"nominatim_base_url": "https://geocoder.example"}
    )
    with respx.mock as mock:
        endpoint = mock.get("https://geocoder.example/search").respond(json=[
            {"osm_type": "node", "osm_id": 111, "lat": "999", "lon": "77", "name": "Invalid"},
            external, external,
        ])
        result = client.get("/api/places/search", params={
            "q": "Cubbon Park", "locality": "Bengaluru",
            "latitude": 12.9, "longitude": 77.7,
        })
        assert result.status_code == 200
        assert result.json()["count"] == 1
        candidate = result.json()["results"][0]
        assert candidate["id"] == "way:321"
        assert candidate["source"] == "openstreetmap"
        assert candidate["matchScore"] is None
        assert candidate["matchType"] == "external"
        assert endpoint.calls.last.request.url.params["q"] == "cubbon park, Bengaluru"
        assert "latitude" not in endpoint.calls.last.request.url.params
        assert endpoint.calls.last.request.headers["User-Agent"] == "BolChaal/1.0"
        legacy = client.get("/api/destination", params={"q": "Cubbon Park"})
        assert legacy.json()["source"] == "openstreetmap"
        excluded = client.get("/api/places/search", params={"q": "Cubbon Park", "exclude": "way:321"})
        assert excluded.json()["count"] == 0
        generic = client.get("/api/places/search", params={"q": "park"})
        assert generic.json()["count"] == 0
        assert endpoint.call_count == 3
        client.app.state.landmark_supabase = FakeLandmarkSupabase([landmark(500, name="Cubbon Park")])
        local = client.get("/api/places/search", params={"q": "Cubbon Park"})
        assert local.json()["results"][0]["source"] == "bolchaal"
        assert endpoint.call_count == 3


def test_nominatim_provider_error_preserves_no_match():
    import respx

    client = client_with(FakeLandmarkSupabase([]))
    client.app.state.settings = client.app.state.settings.model_copy(
        update={"nominatim_base_url": "https://geocoder.example"}
    )
    with respx.mock as mock:
        mock.get("https://geocoder.example/search").respond(status_code=503)
        response = client.get("/api/destination", params={"q": "Unknown Place"})
        assert response.status_code == 200
        assert response.json() == {"results": [], "source": "landmarks"}


def test_public_nominatim_requires_opt_in_and_caches(monkeypatch):
    import respx
    from app.services import nominatim

    monkeypatch.setattr(nominatim, "_public_gate", nominatim.PublicNominatimGate())
    client = client_with(FakeLandmarkSupabase([]))
    client.app.state.settings = client.app.state.settings.model_copy(
        update={"nominatim_base_url": "https://nominatim.openstreetmap.org",
                "nominatim_allow_public": False}
    )
    with respx.mock as mock:
        endpoint = mock.get("https://nominatim.openstreetmap.org/search").respond(json=[
            {"osm_type": "way", "osm_id": 321, "name": "Cubbon Park",
             "lat": "12.976", "lon": "77.592", "type": "park"}
        ])
        assert client.get("/api/destination", params={"q": "Cubbon Park"}).json()["results"] == []
        assert endpoint.call_count == 0
        client.app.state.settings = client.app.state.settings.model_copy(
            update={"nominatim_allow_public": True}
        )
        assert client.get("/api/destination", params={"q": "Cubbon Park"}).json()["source"] == "openstreetmap"
        assert client.get("/api/places/search", params={"q": "Cubbon Park", "exclude": "way:321"}).json()["count"] == 0
        assert client.get("/api/destination", params={"q": "Cubbon Park"}).json()["source"] == "openstreetmap"
        assert endpoint.call_count == 1
        assert "github.com/DEVelooper29/BolChaal" in endpoint.calls.last.request.headers["User-Agent"]


def test_public_nominatim_rate_limit_and_backoff():
    import asyncio
    from time import monotonic

    import httpx
    import respx
    from app.services.nominatim import PublicNominatimGate, _PUBLIC_INTERVAL

    settings = client_with(FakeLandmarkSupabase([])).app.state.settings

    async def exercise():
        gate = PublicNominatimGate()
        starts = []

        def respond(request):
            starts.append(monotonic())
            if len(starts) == 3:
                return httpx.Response(429, headers={"Retry-After": "1200"})
            return httpx.Response(200, json=[])

        with respx.mock as mock:
            endpoint = mock.get("https://nominatim.openstreetmap.org/search").mock(side_effect=respond)
            await asyncio.gather(gate.search("First place", settings), gate.search("Second place", settings))
            assert starts[1] - starts[0] >= _PUBLIC_INTERVAL - 0.01
            assert await gate.search("First place", settings) == []
            assert endpoint.call_count == 2
            try:
                await gate.search("Third place", settings)
            except httpx.HTTPStatusError as exc:
                assert exc.response.status_code == 429
            else:
                raise AssertionError("Expected 429")
            assert await gate.search("Fourth place", settings) == []
            assert endpoint.call_count == 3
            assert gate.blocked_until > monotonic() + 1190

    asyncio.run(exercise())
