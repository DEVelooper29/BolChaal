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
        turn = progress(
            client, 77.6, speed=8,
        )
        assert turn["event"] == "maneuver_approaching"
        assert turn["nextManeuver"]["instruction"] == "Turn right"

        repeated = progress(
            client, 77.6001,
            previousDistance=turn["distanceAlongRoute"],
            announcedIds=[turn["eventId"]], speed=8,
        )
        assert repeated["shouldSpeak"] is False

        approaching = progress(
            client, 77.60062, previousDistance=turn["distanceAlongRoute"],
            announcedIds=[turn["eventId"]], speed=4,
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
        assert first["event"] == "progress"

        between = client.post("/api/navigation/progress", json=close_route | {
            "current": {"latitude": 12.9, "longitude": 77.60085}, "accuracy": 5,
            "passedIds": ["node:1"],
        }).json()
        assert between["checkpointGapMeters"] == 80.0
        assert between["needsEarlyCheckpointCue"] is False
        assert between["event"] == "progress"
        assert between["shouldSpeak"] is False

        approach = client.post("/api/navigation/progress", json=close_route | {
            "current": {"latitude": 12.9, "longitude": 77.6011}, "accuracy": 5,
            "passedIds": ["node:1"],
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
    assert result["landmarkWarningDistance"] == 35


def test_turn_before_landmark_wins_when_both_announcement_windows_overlap():
    route = ROUTE | {
        "steps": [ROUTE["steps"][1]],
        "landmarks": [ROUTE["landmarks"][0] | {
            "distanceAlongRoute": 130.0, "maneuverIndex": 2,
        }],
    }
    with TestClient(create_app()) as client:
        result = client.post("/api/navigation/progress", json=route | {
            "current": {"latitude": 12.9, "longitude": 77.6007},
            "accuracy": 3, "speed": 15, "updateIntervalSeconds": 1,
            "previousDistance": 60,
            "announcedIds": ["landmark:node:1:next"],
        }).json()
    assert result["distanceToNextManeuver"] < result["distanceToNextLandmark"]
    assert result["event"] == "maneuver_approaching"
    assert result["nextManeuver"]["instruction"] == "Turn left"


def test_warning_uses_speed_and_progress_cadence_instead_of_firing_at_landmark():
    route = ROUTE | {
        "geometry": [ROUTE["geometry"][0], {"latitude": 12.9, "longitude": 77.6037}],
        "distanceMeters": 400.0,
        "destination": {"latitude": 12.9, "longitude": 77.6037},
        "steps": [],
        "landmarks": [ROUTE["landmarks"][0] | {"distanceAlongRoute": 300.0}],
    }
    updates = {
        "accuracy": 3, "speed": 8.3, "updateIntervalSeconds": 1,
        "announcedIds": ["landmark:node:1:next"],
    }
    with TestClient(create_app()) as client:
        early = progress(client, 77.6015, **(route | updates | {"previousDistance": 150}))
        approaching = progress(client, 77.6025, **(route | updates | {"previousDistance": 260}))
        slower_cadence = progress(client, 77.6015, **(route | updates | {
            "previousDistance": 150, "updateIntervalSeconds": 10,
        }))
    assert early["event"] != "checkpoint_approaching"
    assert early["distanceToNextLandmark"] > early["landmarkWarningDistance"]
    assert abs(early["landmarkWarningDistance"] - 49.8) < 0.01
    assert approaching["event"] == "checkpoint_approaching"
    assert 0 < approaching["distanceToNextLandmark"] <= approaching["landmarkWarningDistance"]
    assert slower_cadence["landmarkWarningDistance"] > early["landmarkWarningDistance"]
    assert approaching["effectiveSpeed"] >= 8.3


def test_next_landmark_is_never_announced_until_previous_landmark_is_passed():
    route = ROUTE | {
        "steps": [],
        "landmarks": [
            ROUTE["landmarks"][0],
            ROUTE["landmarks"][1] | {"distanceAlongRoute": 210.0},
        ],
    }
    with TestClient(create_app()) as client:
        before_crossing = client.post("/api/navigation/progress", json=route | {
            "current": {"latitude": 12.9, "longitude": 77.60055},
            "accuracy": 3, "speed": 5, "updateIntervalSeconds": 1,
            "previousDistance": 50,
            "announcedIds": ["landmark:node:1:next", "landmark:node:1:approaching"],
        }).json()
        after_crossing = client.post("/api/navigation/progress", json=route | {
            "current": {"latitude": 12.9, "longitude": 77.60122},
            "accuracy": 3, "speed": 5, "updateIntervalSeconds": 1,
            "previousDistance": 124,
            "passedIds": ["node:1"],
            "announcedIds": ["landmark:node:1:next", "landmark:node:1:approaching"],
        }).json()

    assert before_crossing["nextLandmark"]["id"] == "node:1"
    assert before_crossing["eventId"] != "landmark:node:2:next"
    assert "landmark:node:2:next" not in before_crossing["additionalEventIds"]
    assert after_crossing["event"] == "checkpoint_next"
    assert after_crossing["nextLandmark"]["id"] == "node:2"


def test_navigation_progress_arrives_only_near_the_route_destination():
    with TestClient(create_app()) as client:
        arrived = progress(client, 77.602)
        assert arrived["arrived"] is True
        assert arrived["event"] == "arrived"
        assert arrived["shouldSpeak"] is True

        inaccurate = progress(client, 77.602, accuracy=100)
        assert inaccurate["arrived"] is False


def test_off_route_and_inaccurate_fixes_do_not_advance_landmarks():
    with TestClient(create_app()) as client:
        body = ROUTE | {"current": {"latitude": 12.901, "longitude": 77.6016},
                        "previousDistance": 20, "travelMode": "car", "accuracy": 5}
        off = client.post("/api/navigation/progress", json=body).json()
        assert off["offRoute"] and off["distanceAlongRoute"] == 20
        assert off["passedIds"] == [] and off["newlyPassed"] == []
        assert off["offRouteThresholdMeters"] == 35
        uncertain = client.post("/api/navigation/progress", json=body | {"accuracy": 60}).json()
        assert not uncertain["offRoute"] and not uncertain["shouldSpeak"]
        assert uncertain["distanceAlongRoute"] == 20 and not uncertain["arrived"]


def test_deviation_threshold_depends_on_mode_and_accuracy():
    with TestClient(create_app()) as client:
        body = ROUTE | {"current": {"latitude": 12.90025, "longitude": 77.6005}, "accuracy": 5}
        walk = client.post("/api/navigation/progress", json=body | {"travelMode": "walking"}).json()
        car = client.post("/api/navigation/progress", json=body | {"travelMode": "car"}).json()
        uncertain = client.post("/api/navigation/progress", json=body | {"travelMode": "walking", "accuracy": 30}).json()
        assert walk["offRoute"] and not car["offRoute"] and not uncertain["offRoute"]
        assert uncertain["offRouteThresholdMeters"] == 45
