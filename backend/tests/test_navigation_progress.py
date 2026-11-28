from fastapi.testclient import TestClient

from app.main import create_app


ROUTE = {
    "geometry": [
        {"latitude": 12.9, "longitude": 77.6},
        {"latitude": 12.9, "longitude": 77.601},
    ],
    "distanceMeters": 108.0,
    "destination": {"latitude": 12.9, "longitude": 77.601},
    "steps": [{
        "index": 1, "instruction": "Turn right", "type": "turn",
        "distanceAlongRoute": 45.0,
    }],
    "landmarks": [{
        "id": "node:1", "name": "Corner shop", "distanceAlongRoute": 45.0,
        "distanceFromRoute": 2.0, "relevance": 1.0, "maneuverIndex": 1,
    }],
}


def progress(client, longitude, **updates):
    body = ROUTE | {
        "current": {"latitude": 12.9, "longitude": longitude},
        "accuracy": 5,
    } | updates
    response = client.post("/api/navigation/progress", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_navigation_progress_announces_each_checkpoint_once_and_never_moves_backwards():
    with TestClient(create_app()) as client:
        approaching = progress(client, 77.6001)
        assert approaching["event"] == "checkpoint_approaching"
        assert approaching["shouldSpeak"] is True
        assert approaching["checkpointManeuver"]["instruction"] == "Turn right"

        repeated = progress(
            client, 77.6001,
            previousDistance=approaching["distanceAlongRoute"],
            announcedIds=[approaching["eventId"]],
        )
        assert repeated["shouldSpeak"] is False

        passed = progress(
            client, 77.6007,
            previousDistance=approaching["distanceAlongRoute"],
        )
        assert passed["event"] == "checkpoint_passed"
        assert passed["passedIds"] == ["node:1"]

        noisy_older_fix = progress(
            client, 77.6002,
            previousDistance=passed["distanceAlongRoute"],
            passedIds=passed["passedIds"],
        )
        assert noisy_older_fix["distanceAlongRoute"] == passed["distanceAlongRoute"]


def test_navigation_progress_arrives_only_near_the_route_destination():
    with TestClient(create_app()) as client:
        arrived = progress(client, 77.601)
        assert arrived["arrived"] is True
        assert arrived["event"] == "arrived"
        assert arrived["shouldSpeak"] is True

        inaccurate = progress(client, 77.601, accuracy=100)
        assert inaccurate["arrived"] is False
