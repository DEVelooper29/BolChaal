from fastapi.testclient import TestClient

from app.main import create_app


ROUTE = {
    "geometry": [
        {"latitude": 12.9, "longitude": 77.6},
        {"latitude": 12.9, "longitude": 77.602},
    ],
    "distanceMeters": 216.0,
    "destination": {"latitude": 12.9, "longitude": 77.602},
    "steps": [{
        "index": 1, "instruction": "Turn right", "type": "turn",
        "modifier": "right", "distanceAlongRoute": 35.0,
    }, {
        "index": 2, "instruction": "Turn left", "type": "turn",
        "modifier": "left", "distanceAlongRoute": 120.0,
    }],
    "landmarks": [{
        "id": "node:1", "name": "Corner shop", "distanceAlongRoute": 70.0,
        "distanceFromRoute": 2.0, "relevance": 1.0, "maneuverIndex": None,
    }, {
        "id": "node:2", "name": "Clock tower", "distanceAlongRoute": 160.0,
        "distanceFromRoute": 3.0, "relevance": 1.0, "maneuverIndex": None,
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
        next_landmark = progress(client, 77.6)
        assert next_landmark["event"] == "checkpoint_next"
        assert next_landmark["directionsToNextLandmark"][0]["instruction"] == "Turn right"

        turn = progress(
            client, 77.6001, announcedIds=[next_landmark["eventId"]], speed=8,
        )
        assert turn["event"] == "maneuver_approaching"
        assert turn["nextManeuver"]["instruction"] == "Turn right"

        repeated = progress(
            client, 77.6001,
            previousDistance=turn["distanceAlongRoute"],
            announcedIds=[next_landmark["eventId"], turn["eventId"]], speed=8,
        )
        assert repeated["shouldSpeak"] is False

        approaching = progress(
            client, 77.60062, previousDistance=turn["distanceAlongRoute"],
            announcedIds=[next_landmark["eventId"], turn["eventId"]], speed=4,
        )
        assert approaching["event"] == "checkpoint_approaching"
        assert approaching["followingLandmark"]["name"] == "Clock tower"
        assert approaching["additionalEventIds"] == []
        assert approaching["directionsToFollowingLandmark"][0]["instruction"] == "Turn left"

        passed = progress(client, 77.6009, previousDistance=approaching["distanceAlongRoute"])
        assert passed["event"] != "checkpoint_passed"
        assert passed["passedIds"] == ["node:1"]

        noisy_older_fix = progress(
            client, 77.6002,
            previousDistance=passed["distanceAlongRoute"],
            passedIds=passed["passedIds"],
        )
        assert noisy_older_fix["distanceAlongRoute"] == passed["distanceAlongRoute"]


def test_close_checkpoints_get_only_approach_cue_while_far_ones_get_two_cues():
    close_route = ROUTE | {
        "landmarks": [
            ROUTE["landmarks"][0],
            ROUTE["landmarks"][1] | {"distanceAlongRoute": 150.0},
        ],
        "steps": [],
    }
    with TestClient(create_app()) as client:
        first = client.post("/api/navigation/progress", json=close_route | {
            "current": {"latitude": 12.9, "longitude": 77.6}, "accuracy": 5,
        }).json()
        assert first["event"] == "checkpoint_next"

        between = client.post("/api/navigation/progress", json=close_route | {
            "current": {"latitude": 12.9, "longitude": 77.60085}, "accuracy": 5,
            "passedIds": ["node:1"], "announcedIds": [first["eventId"]],
        }).json()
        assert between["checkpointGapMeters"] == 80.0
        assert between["needsEarlyCheckpointCue"] is False
        assert between["event"] == "progress"
        assert between["shouldSpeak"] is False

        approach = client.post("/api/navigation/progress", json=close_route | {
            "current": {"latitude": 12.9, "longitude": 77.6010}, "accuracy": 5,
            "passedIds": ["node:1"], "announcedIds": [first["eventId"]],
        }).json()
        assert approach["event"] == "checkpoint_approaching"


def test_checkpoint_warning_wins_over_nearby_turn_and_marks_turn_announced():
    route = ROUTE | {
        "landmarks": [ROUTE["landmarks"][0] | {
            "distanceAlongRoute": 40.0, "maneuverIndex": 1,
        }],
    }
    with TestClient(create_app()) as client:
        result = client.post("/api/navigation/progress", json=route | {
            "current": {"latitude": 12.9, "longitude": 77.6002},
            "accuracy": 5, "speed": 5,
            "announcedIds": ["landmark:node:1:next"],
        }).json()
    assert result["event"] == "checkpoint_approaching"
    assert result["checkpointManeuver"]["instruction"] == "Turn right"
    assert result["additionalEventIds"] == ["maneuver:1:approaching"]
    assert result["landmarkWarningDistance"] >= 70


def test_navigation_progress_arrives_only_near_the_route_destination():
    with TestClient(create_app()) as client:
        arrived = progress(client, 77.602)
        assert arrived["arrived"] is True
        assert arrived["event"] == "arrived"
        assert arrived["shouldSpeak"] is True

        inaccurate = progress(client, 77.602, accuracy=100)
        assert inaccurate["arrived"] is False
