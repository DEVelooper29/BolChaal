from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.landmarks import cluster_route_landmarks
from app.settings import Settings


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


class RpcQuery:
    def __init__(self, rows, calls, error=None) -> None:
        self.rows = rows
        self.calls = calls
        self.error = error
        self.start = 0
        self.end = len(rows) - 1

    def range(self, start, end):
        self.start = start
        self.end = end
        self.calls["ranges"].append((start, end))
        return self

    def execute(self):
        if self.error:
            raise self.error
        return SimpleNamespace(data=self.rows[self.start : self.end + 1])


class LandmarkSupabase:
    def __init__(self, rows=None, error=None) -> None:
        self.rows = rows or []
        self.error = error
        self.calls = {"rpc": [], "ranges": [], "tables": []}

    def rpc(self, name, params):
        self.calls["rpc"].append((name, params))
        return RpcQuery(self.rows, self.calls, self.error)

    def table(self, name):
        self.calls["tables"].append(name)
        raise AssertionError("route landmark retrieval must not query a table")


def route_client(
    response: FakeResponse,
    landmark_supabase=None,
    *,
    corridor=50.0,
    max_landmarks=2000,
    page_size=1000,
    osrm_timeout_seconds=60.0,
):
    app = create_app()
    http = FakeHTTP(response)
    app.state.http = http
    app.state.landmark_supabase = landmark_supabase
    app.state.settings = Settings(
        _env_file=None,
        landmark_corridor_meters=corridor,
        max_route_landmarks=max_landmarks,
        landmark_rpc_page_size=page_size,
        osrm_base_url="https://router.test",
        osrm_walking_base_url="https://router.test/routed-foot",
        osrm_cycling_base_url="https://router.test/routed-bike",
        osrm_timeout_seconds=osrm_timeout_seconds,
    )
    return TestClient(app), http


def valid_body():
    return {
        "start": {"latitude": 12.9, "longitude": 77.6},
        "destination": {"latitude": 12.91, "longitude": 77.61},
    }


def osrm_route(*, coordinates=None, distance=1500.5, duration=420.2):
    coordinates = coordinates or [[77.6, 12.9], [77.605, 12.905], [77.61, 12.91]]
    return {
        "code": "Ok",
        "waypoints": [
            {"location": [77.6001, 12.9001]},
            {"location": [77.6099, 12.9099]},
        ],
        "routes": [
            {
                "distance": distance,
                "duration": duration,
                "geometry": {"type": "LineString", "coordinates": coordinates},
                "legs": [
                    {
                        "steps": [
                            {
                                "distance": 100,
                                "duration": 30,
                                "name": "Main Road",
                                "maneuver": {
                                    "type": "depart",
                                    "modifier": "right",
                                    "location": coordinates[0],
                                    "bearing_before": 0,
                                    "bearing_after": 45,
                                },
                            },
                            {
                                "distance": 1400.5,
                                "duration": 390.2,
                                "name": "Second Road",
                                "maneuver": {
                                    "type": "roundabout",
                                    "location": coordinates[1],
                                    "exit": 2,
                                },
                            },
                            {
                                "distance": 0,
                                "duration": 0,
                                "name": "",
                                "maneuver": {
                                    "type": "arrive",
                                    "location": coordinates[-1],
                                },
                            },
                        ]
                    }
                ],
            }
        ],
    }


def landmark(osm_id, *, progress, name=None, distance=5.0, osm_type="node"):
    return {
        "osm_id": osm_id,
        "osm_type": osm_type,
        "name": name or f"Landmark {osm_id}",
        "category": "shop",
        "aliases": [f"Alias {osm_id}"],
        "latitude": 12.9 + (0.01 * progress),
        "longitude": 77.6 + (0.01 * progress),
        "distance_from_route": distance,
        "route_progress": progress,
    }


def test_route_landmark_clusters_have_bounded_span_and_stable_selection():
    landmarks = [
        {"id": "far", "distanceAlongRoute": 0, "distanceFromRoute": 20,
         "relevance": 1, "maneuverIndex": None},
        {"id": "close", "distanceAlongRoute": 40, "distanceFromRoute": 3,
         "relevance": 1, "maneuverIndex": None},
        {"id": "turn", "distanceAlongRoute": 90, "distanceFromRoute": 15,
         "relevance": 1, "maneuverIndex": 2},
        {"id": "later", "distanceAlongRoute": 130, "distanceFromRoute": 8,
         "relevance": 1, "maneuverIndex": None},
        {"id": "last", "distanceAlongRoute": 260, "distanceFromRoute": 5,
         "relevance": 1, "maneuverIndex": None},
    ]
    # The maneuver landmark wins its cluster and suppresses the adjacent
    # cluster winner only 40 m farther along the route.
    assert [item["id"] for item in cluster_route_landmarks(
        landmarks, 120, maneuver_distances={"turn": 0},
    )] == [
        "turn", "last",
    ]


def test_missing_and_non_finite_coordinates_do_not_call_osrm() -> None:
    client, http = route_client(FakeResponse(payload=osrm_route()))
    missing = client.post("/api/route", json={"start": valid_body()["start"]})
    non_finite = client.post(
        "/api/route",
        content=(
            '{"start":{"latitude":NaN,"longitude":77.6},'
            '"destination":{"latitude":12.91,"longitude":77.61}}'
        ),
        headers={"Content-Type": "application/json"},
    )
    assert missing.status_code == 400
    assert non_finite.status_code == 400
    assert set(missing.json()) == {"error"}
    assert http.calls == []


def test_osrm_failure_returns_gateway_error() -> None:
    client, _ = route_client(FakeResponse(status_code=503, payload={}))
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 502
    assert response.json() == {"error": "Routing service is unavailable."}


def test_invalid_osrm_response_returns_no_route() -> None:
    client, _ = route_client(FakeResponse(payload={"code": "NoRoute", "routes": []}))
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 404
    assert response.json() == {"error": "No route found for this destination."}


def test_route_returns_navigation_geometry_and_all_maneuvers() -> None:
    client, http = route_client(FakeResponse(payload=osrm_route()))
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    payload = response.json()
    assert payload["distanceMeters"] == 1500.5
    assert payload["durationSeconds"] == 420.2
    assert payload["geometry"] == [
        {"latitude": 12.9, "longitude": 77.6},
        {"latitude": 12.905, "longitude": 77.605},
        {"latitude": 12.91, "longitude": 77.61},
    ]
    assert len(payload["routeId"]) >= 32
    assert payload["snappedStart"] == {"latitude": 12.9001, "longitude": 77.6001}
    assert payload["snappedDestination"] == {"latitude": 12.9099, "longitude": 77.6099}
    assert len(payload["cumulativeDistances"]) == len(payload["geometry"])
    assert payload["cumulativeDistances"][0] == 0
    assert payload["cumulativeDistances"] == sorted(payload["cumulativeDistances"])
    assert payload["geometryLengthMeters"] == payload["cumulativeDistances"][-1]
    assert [step["type"] for step in payload["steps"]] == ["depart", "roundabout", "arrive"]
    assert payload["steps"][0] == {
        "index": 0,
        "instruction": "Start",
        "distance": 100.0,
        "duration": 30.0,
        "name": "Main Road",
        "type": "depart",
        "modifier": "right",
        "maneuverLocation": {"latitude": 12.9, "longitude": 77.6},
        "bearingBefore": 0,
        "bearingAfter": 45,
        "distanceAlongRoute": 0.0,
        "durationAlongRoute": 0.0,
    }
    assert payload["steps"][1]["distanceAlongRoute"] == 100.0
    assert payload["steps"][1]["durationAlongRoute"] == 30.0
    assert payload["steps"][1]["exit"] == 2
    assert payload["steps"][2]["distance"] == 0.0
    assert payload["steps"][2]["distanceAlongRoute"] == 1500.5
    assert payload["steps"][2]["durationAlongRoute"] == 420.2
    assert payload["landmarkStatus"] == "unavailable"
    assert payload["attribution"] == "Routing by OSRM; map data © OpenStreetMap contributors."
    assert http.calls[0]["url"].startswith("https://router.test/route/v1/driving/")
    assert "77.6,12.9;77.61,12.91" in http.calls[0]["url"]


def test_route_forwards_configured_osrm_timeout() -> None:
    client, http = route_client(FakeResponse(payload=osrm_route()), osrm_timeout_seconds=23.0)
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    assert http.calls[0]["timeout"] == 23.0


def test_route_handles_duplicate_geometry_and_zero_length() -> None:
    payload = osrm_route(
        coordinates=[[77.6, 12.9], [77.6, 12.9], [77.6, 12.9]],
        distance=0,
        duration=0,
    )
    client, _ = route_client(FakeResponse(payload=payload))
    result = client.post("/api/route", json=valid_body()).json()
    assert result["cumulativeDistances"] == [0.0, 0.0, 0.0]
    assert result["geometryLengthMeters"] == 0.0


def test_optional_maneuver_metadata_is_safe() -> None:
    payload = osrm_route()
    payload["routes"][0]["legs"][0]["steps"] = [
        {"distance": 0, "duration": 0, "maneuver": {"type": "arrive"}}
    ]
    client, _ = route_client(FakeResponse(payload=payload))
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    step = response.json()["steps"][0]
    assert step["maneuverLocation"] == {"latitude": 12.9, "longitude": 77.6}
    assert "bearingBefore" not in step
    assert "modifier" not in step


def test_route_calls_postgis_rpc_with_geojson_and_configured_corridor() -> None:
    supabase = LandmarkSupabase([landmark(10, progress=0.5)])
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase, corridor=75.0)
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    name, params = supabase.calls["rpc"][0]
    assert name == "get_route_landmarks"
    assert params["corridor_meters"] == 75.0
    assert params["route_geojson"]["type"] == "LineString"
    assert params["route_geojson"]["coordinates"][0] == [77.6, 12.9]
    assert supabase.calls["tables"] == []


def test_debug_landmark_diagnostics_report_all_pages_and_route_segments() -> None:
    rows = [landmark(index, progress=(index + 0.5) / 10) for index in range(10)]
    supabase = LandmarkSupabase(rows)
    client, _ = route_client(
        FakeResponse(payload=osrm_route()), supabase, max_landmarks=20, page_size=4
    )
    response = client.post("/api/route?debugLandmarks=true", json=valid_body())
    assert response.status_code == 200
    diagnostics = response.json()["landmarkDiagnostics"]
    assert diagnostics == {
        "supabaseFetched": 10,
        "backendReturned": 10,
        "pagesFetched": 3,
        "progressSegments": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    }
    assert supabase.calls["ranges"] == [(0, 3), (4, 7), (8, 11)]


def test_landmark_diagnostics_are_absent_without_development_flag() -> None:
    supabase = LandmarkSupabase([landmark(1, progress=0.5)])
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)
    payload = client.post("/api/route", json=valid_body()).json()
    assert "landmarkDiagnostics" not in payload


def test_landmarks_have_stable_ids_are_deduplicated_and_in_travel_order() -> None:
    supabase = LandmarkSupabase([
        landmark(2, progress=0.8, osm_type="way"),
        landmark(1, progress=0.2),
        landmark(1, progress=0.2, name="Duplicate"),
    ])
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)
    payload = client.post("/api/route", json=valid_body()).json()
    assert payload["landmarkStatus"] == "available"
    assert [item["id"] for item in payload["landmarks"]] == ["node:1", "way:2"]
    assert payload["landmarks"][0]["osmId"] == "1"
    assert payload["landmarks"][0]["aliases"] == ["Alias 1"]
    assert payload["landmarks"][0]["source"] == "openstreetmap"
    assert payload["landmarks"][0]["side"] == "near route"
    assert payload["landmarks"][0]["distanceFromRoute"] == 5.0
    assert payload["landmarks"][0]["distanceAlongRoute"] < payload["landmarks"][1]["distanceAlongRoute"]


def test_landmark_pagination_and_truncation() -> None:
    supabase = LandmarkSupabase([landmark(index, progress=index / 10) for index in range(1, 6)])
    client, _ = route_client(
        FakeResponse(payload=osrm_route()), supabase, max_landmarks=3, page_size=2
    )
    payload = client.post("/api/route", json=valid_body()).json()
    assert payload["landmarkStatus"] == "truncated"
    assert len(payload["landmarks"]) == 3
    assert supabase.calls["ranges"] == [(0, 1), (2, 3)]


def test_empty_landmark_result_is_available() -> None:
    supabase = LandmarkSupabase([])
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)
    payload = client.post("/api/route", json=valid_body()).json()
    assert payload["landmarks"] == []
    assert payload["landmarkStatus"] == "available"


def test_rpc_failure_returns_route_with_unavailable_landmarks() -> None:
    supabase = LandmarkSupabase(error=RuntimeError("database unavailable"))
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    assert response.json()["landmarks"] == []
    assert response.json()["landmarkStatus"] == "unavailable"


def test_missing_privileged_client_returns_route_with_unavailable_landmarks() -> None:
    client, _ = route_client(FakeResponse(payload=osrm_route()), None)
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    assert response.json()["landmarkStatus"] == "unavailable"


def test_transport_modes_select_distinct_osrm_graphs():
    client, http = route_client(FakeResponse(payload=osrm_route()))
    for mode, prefix in [("car", "https://router.test/"), ("walking", "https://router.test/routed-foot/"), ("cycling", "https://router.test/routed-bike/")]:
        for endpoint in ("/api/route", "/api/routes"):
            response = client.post(endpoint, json=valid_body() | {"travelMode": mode})
            assert response.status_code == 200
            assert response.json()["travelMode"] == mode
            assert http.calls[-1]["url"].startswith(prefix + "route/v1/driving/")
    count = len(http.calls)
    assert client.post("/api/route", json=valid_body() | {"travelMode": "invalid"}).status_code in (400, 422)
    assert len(http.calls) == count


def ors_route():
    return {
        "type": "FeatureCollection",
        "features": [{
            "geometry": {"type": "LineString", "coordinates": [[77.6, 12.9], [77.605, 12.905], [77.61, 12.91]]},
            "properties": {
                "summary": {"distance": 1600, "duration": 450},
                "segments": [{"steps": [
                    {"type": 11, "instruction": "Head north", "distance": 800, "duration": 200, "way_points": [0, 1]},
                    {"type": 1, "instruction": "Turn right", "distance": 800, "duration": 250, "way_points": [1, 2]},
                    {"type": 10, "instruction": "Arrive", "distance": 0, "duration": 0, "way_points": [2, 2]},
                ]}],
            },
        }],
    }


def fallback_client(monkeypatch, primary, fallback, supabase=None):
    import httpx
    from app.services import routing
    monkeypatch.setattr(routing, "_OSRM_RETRY_AFTER", {})
    client, _ = route_client(primary, supabase)
    client.app.state.settings = Settings(
        _env_file=None, osrm_base_url="https://router.test",
        osrm_walking_base_url="https://router.test/foot",
        osrm_cycling_base_url="https://router.test/bike",
        ors_api_key="test-key",
    )

    class HTTP(FakeHTTP):
        async def get(self, url, **kwargs):
            self.calls.append({"method": "GET", "url": url, **kwargs})
            if isinstance(primary, Exception):
                raise primary
            return primary

        async def post(self, url, **kwargs):
            self.calls.append({"method": "POST", "url": url, **kwargs})
            return fallback

    http = HTTP(primary)
    client.app.state.http = http
    return client, http


def test_ors_fallback_preserves_geometry_steps_and_landmarks(monkeypatch):
    supabase = LandmarkSupabase([landmark(10, progress=0.5)])
    client, http = fallback_client(monkeypatch, FakeResponse(503), FakeResponse(payload=ors_route()), supabase)
    response = client.post("/api/route", json=valid_body())
    assert response.status_code == 200
    payload = response.json()
    assert payload["distanceMeters"] == 1600
    assert payload["durationSeconds"] == 450
    assert payload["steps"][1]["modifier"] == "right"
    assert payload["steps"][1]["distanceAlongRoute"] == 800
    assert payload["steps"][1]["maneuverLocation"] == payload["geometry"][1]
    assert payload["steps"][-1]["type"] == "arrive"
    assert "openrouteservice" in payload["attribution"]
    assert supabase.calls["rpc"][0][1]["route_geojson"]["coordinates"] == ors_route()["features"][0]["geometry"]["coordinates"]
    assert http.calls[0]["timeout"] == 6
    assert http.calls[1]["headers"]["Authorization"] == "test-key"
    assert http.calls[1]["url"] == "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson"
    assert client.post("/api/routes", json=valid_body()).status_code == 200
    assert [call["method"] for call in http.calls] == ["GET", "POST", "POST"]


def test_ors_profiles_and_no_route_fallback(monkeypatch):
    client, http = fallback_client(monkeypatch, FakeResponse(payload={"code": "NoRoute"}), FakeResponse(payload=ors_route()))
    for mode, profile in [("walking", "foot-walking"), ("cycling", "cycling-regular")]:
        response = client.post("/api/routes", json=valid_body() | {"travelMode": mode})
        assert response.status_code == 200
        assert response.json()["travelMode"] == mode
        assert http.calls[-1]["url"].endswith(f"/{profile}/geojson")


def test_ors_not_called_on_primary_success(monkeypatch):
    client, http = fallback_client(monkeypatch, FakeResponse(payload=osrm_route()), FakeResponse(503))
    assert client.post("/api/route", json=valid_body()).status_code == 200
    assert [call["method"] for call in http.calls] == ["GET"]


def test_ors_fallback_on_timeout_and_invalid_response(monkeypatch):
    import httpx
    for primary in [httpx.ReadTimeout("timeout"), FakeResponse(payload={"code": "Ok", "routes": [{}]})]:
        client, http = fallback_client(monkeypatch, primary, FakeResponse(payload=ors_route()))
        assert client.post("/api/routes", json=valid_body()).status_code == 200
        assert [call["method"] for call in http.calls] == ["GET", "POST"]


def test_both_providers_fail_without_fake_route(monkeypatch):
    client, _ = fallback_client(monkeypatch, FakeResponse(503), FakeResponse(429))
    assert client.post("/api/routes", json=valid_body()).status_code == 502
    client, _ = fallback_client(monkeypatch, FakeResponse(payload={"code": "NoRoute"}), FakeResponse(404, {"error": {"code": 2009}}))
    assert client.post("/api/routes", json=valid_body()).status_code == 404
