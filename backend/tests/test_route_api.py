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


class LandmarkQuery:
    def __init__(self, rows) -> None:
        self.rows = rows

    def select(self, *_args):
        return self

    def eq(self, *_args):
        return self

    def limit(self, *_args):
        return self

    def execute(self):
        return SimpleNamespace(data=self.rows, error=None)


class LandmarkSupabase:
    def __init__(self, rows) -> None:
        self.rows = rows

    def table(self, _name):
        return LandmarkQuery(self.rows)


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


def test_route_enriches_nearby_landmarks() -> None:
    supabase = LandmarkSupabase(
        [
            {
                "id": "landmark-1",
                "name": "Temple",
                "category": "temple",
                "latitude": 12.905,
                "longitude": 77.605,
                "is_active": True,
            },
            {
                "id": "far-away",
                "name": "Far Away",
                "category": None,
                "latitude": 13.5,
                "longitude": 78.5,
                "is_active": True,
            },
        ]
    )
    client, _ = route_client(FakeResponse(payload=osrm_route()), supabase)

    response = client.post("/api/route", json=valid_body())

    assert response.status_code == 200
    assert [item["name"] for item in response.json()["landmarks"]] == ["Temple"]
    assert response.json()["landmarks"][0]["side"] == "near route"
