from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app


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


class PlaceQuery:
    def __init__(self, rows, calls, error=None) -> None:
        self.rows = rows
        self.calls = calls
        self.error = error

    def select(self, fields):
        self.calls["select"] = fields
        return self

    def eq(self, field, value):
        self.calls.setdefault("filters", []).append((field, "eq", value))
        return self

    def gte(self, field, value):
        self.calls.setdefault("filters", []).append((field, "gte", value))
        return self

    def limit(self, value):
        self.calls["limit"] = value
        return self

    def execute(self):
        if self.error is not None:
            raise RuntimeError("simulated Supabase table query failure")
        # Match the Supabase Python client's success response: data only.
        return SimpleNamespace(data=self.rows)


class PlaceSupabase:
    def __init__(self, rows, error=None) -> None:
        self.rows = rows
        self.error = error
        self.calls = {"tables": []}

    def table(self, name):
        self.calls["tables"].append(name)
        return PlaceQuery(self.rows, self.calls, self.error)


def route_client(response: FakeResponse, supabase=None):
    app = create_app()
    http = FakeHTTP(response)
    app.state.http = http
    app.state.supabase = supabase
    return TestClient(app), http


def valid_body():
    return {
        "start": {"latitude": 12.9, "longitude": 77.6},
        "destination": {"latitude": 12.91, "longitude": 77.61},
    }


def osrm_route():
    return {
        "code": "Ok",
        "routes": [
            {
                "distance": 1500.5,
                "duration": 420.2,
                "geometry": {
                    "coordinates": [[77.6, 12.9], [77.61, 12.91]]
                },
                "legs": [
                    {
                        "steps": [
                            {
                                "distance": 100,
                                "duration": 30,
                                "name": "Main Road",
                                "maneuver": {"type": "turn", "modifier": "left"},
                            },
                            {
                                "distance": 2,
                                "duration": 1,
                                "name": "",
                                "maneuver": {"type": "arrive"},
                            },
                            {
                                "distance": 0,
                                "duration": 0,
                                "name": "ignored",
                                "maneuver": {"type": "continue"},
                            },
                        ]
                    }
                ],
            }
        ],
    }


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


def test_route_maps_geometry_instructions_and_attribution() -> None:
    client, http = route_client(FakeResponse(payload=osrm_route()))

    response = client.post("/api/route", json=valid_body())

    assert response.status_code == 200
    payload = response.json()
    assert payload["distanceMeters"] == 1500.5
    assert payload["durationSeconds"] == 420.2
    assert payload["geometry"] == [
        {"latitude": 12.9, "longitude": 77.6},
        {"latitude": 12.91, "longitude": 77.61},
    ]
    assert [step["instruction"] for step in payload["steps"]] == [
        "Turn left onto Main Road",
        "You have arrived",
    ]
    assert payload["attribution"] == (
        "Routing by OSRM; map data © OpenStreetMap contributors."
    )
    assert "77.6,12.9;77.61,12.91" in http.calls[0]["url"]
    assert http.calls[0]["timeout"] == 20.0


def test_route_succeeds_when_optional_supabase_reference_query_fails() -> None:
    supabase = PlaceSupabase([], error=True)
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)

    response = client.post("/api/route", json=valid_body())

    assert response.status_code == 200
    assert response.json()["landmarks"] == []


def test_route_uses_high_relevance_places_as_reference_points() -> None:
    supabase = PlaceSupabase(
        [
            {
                "id": "bus-stop",
                "name": "Siddapura Bus Stop",
                "category": "bus_stop",
                "latitude": 12.905,
                "longitude": 77.605,
                "landmark_relevance": 1.0,
                "is_active": True,
            },
            {
                "id": "low-relevance-shop",
                "name": "Small Shop",
                "category": "shop",
                "latitude": 12.905,
                "longitude": 77.605,
                "landmark_relevance": 0.20,
                "is_active": True,
            },
            {
                "id": "far-away",
                "name": "Far Away",
                "category": "park",
                "latitude": 13.5,
                "longitude": 78.5,
                "landmark_relevance": 0.95,
                "is_active": True,
            },
        ]
    )
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)

    response = client.post("/api/route", json=valid_body())

    assert response.status_code == 200
    assert [item["name"] for item in response.json()["landmarks"]] == [
        "Siddapura Bus Stop"
    ]
    assert supabase.calls["tables"] == ["places"]
    assert ("landmark_relevance", "gte", 0.65) in supabase.calls["filters"]
    assert "landmark_id" not in supabase.calls["select"]
