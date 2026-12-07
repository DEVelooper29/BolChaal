import json
from uuid import uuid4

from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from test_agent import Model, START, Tools


def read_events(response):
    assert response.status_code == 200
    assert "text/event-stream" in response.headers["content-type"]
    return [
        (frame.splitlines()[0][7:], json.loads(frame.splitlines()[1][6:]))
        for frame in response.text.split("\n\n") if frame.startswith("event:")
    ]


def test_route_stream_and_json_retry_share_checkpoint(tmp_path):
    tools = Tools([.9])
    payload = {"sessionId": str(uuid4()), "turnId": str(uuid4()),
               "text": "take me to Bus stop", "coordinates": START}
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())) as client:
        events = read_events(client.post("/agent/turn/stream", json=payload))
        assert [event for event, _ in events] == ["route_calculated", "landmarks_ready", "turn_completed"]
        assert all(message["turnId"] == payload["turnId"] for _, message in events)
        final = events[-1][1]["payload"]
        assert final["status"] == "route_ready"
        assert client.post("/agent/turn", json=payload).json() == final
        cached = read_events(client.post("/agent/turn/stream", json=payload))
        assert [event for event, _ in cached] == ["turn_completed"]
        assert cached[0][1]["payload"] == final
    assert tools.calls.count(("route", "node:0")) == 1
    assert tools.calls.count("enrich") == 1


def test_ambiguous_destination_never_emits_route_preview(tmp_path):
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), Tools([.9, .8]), Model())) as client:
        events = read_events(client.post("/agent/turn/stream", json={
            "sessionId": str(uuid4()), "turnId": str(uuid4()),
            "text": "take me to Bus stop", "coordinates": START,
        }))
    assert [event for event, _ in events] == ["turn_completed"]
    assert events[0][1]["payload"]["status"] == "awaiting_selection"
