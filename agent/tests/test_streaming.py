import json
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.models import Intent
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


def test_ambiguous_replacement_clears_preview_and_offers_selectable_matches(tmp_path):
    class ReplacementTools(Tools):
        async def search_destination(self, query, locality, start=None, exclude=None):
            self.calls.append(("query", query))
            return await super().search_destination(query, locality, start, exclude)

    class ReplacementModel(Model):
        async def interpret(self, text, choices, previous_query, language, **kwargs):
            if text == "Take me to Market":
                return Intent(action="clarify", responseLanguage=language, destination="Market",
                              reply="Which market did you mean?")
            if text == "Thanks":
                return Intent(action="chat", responseLanguage=language, reply="You're welcome.")
            return await super().interpret(text, choices, previous_query, language, **kwargs)

    tools = ReplacementTools([.9])
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, ReplacementModel())) as client:
        session = {"sessionId": str(uuid4())}
        ready = client.post("/agent/turn", json=session | {
            "turnId": str(uuid4()), "text": "Take me to Bus stop", "coordinates": START,
        }).json()
        assert ready["status"] == "route_ready"
        chat = client.post("/agent/turn", json=session | {
            "turnId": str(uuid4()), "text": "Thanks",
        }).json()
        assert chat["route"] == ready["route"]
        assert chat["destination"] == ready["destination"]

        tools.scores = [.9, .8]
        tools.calls.clear()
        events = read_events(client.post("/agent/turn/stream", json=session | {
            "turnId": str(uuid4()), "text": "Take me to Market",
        }))
        assert [event for event, _ in events] == ["turn_completed"]
        final = events[0][1]["payload"]
        assert final["status"] == "awaiting_selection"
        assert final["route"] is None and final["destination"] is None
        assert [choice["id"] for choice in final["choices"]] == ["node:0", "node:1"]
        assert UUID(final["choiceSetId"]).version == 4
        assert tools.calls == [("query", "Market"), "local", ("nearby", ["node:0", "node:1"])]

        selected = client.post("/agent/turn", json=session | {
            "turnId": str(uuid4()), "event": "choice",
            "choiceSetId": final["choiceSetId"], "candidateId": "node:1",
        }).json()
        assert selected["status"] == "route_ready"
        assert selected["destination"]["id"] == "node:1"
