from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.models import Enrichment, Intent, Landmark, Place, Route


class Model:
    def __init__(self):
        self.calls = 0

    async def interpret(self, text, choices, previous_query, language, *, context=None):
        self.calls += 1
        if text == "repeat":
            return Intent(action="repeat")
        if text == "distance":
            return Intent(action="distance")
        return Intent(action="navigate", destination=text)

    async def narrate(self, *_):
        return None


class Tools:
    def __init__(self, scores):
        self.scores = scores
        self.calls = []

    async def search_destination(self, query, locality, source):
        self.calls.append(source)
        scores = self.scores if source == "local" else [None]
        return [Place(id=str(i), name=f"Stop {i}", latitude=12.9, longitude=77.6,
                      matchScore=score, source="bolchaal" if source == "local" else "openstreetmap")
                for i, score in enumerate(scores)]

    async def get_nearby_landmarks(self, ids):
        self.calls.append(("nearby", ids))
        return {i: [Landmark(id=i, name=f"Reference {i}", relevance=1, distanceMeters=40)] for i in ids}

    async def calculate_route(self, start, destination):
        self.calls.append(("route", destination.id))
        return Route(geometry=[start], distanceMeters=100, durationSeconds=20, steps=[], attribution="OSM")

    async def get_route_landmarks(self, route):
        self.calls.append("enrich")
        return Enrichment(landmarks=[], landmarkStatus="available")


def turn(client, session, **kwargs):
    payload = {"sessionId": session, "turnId": str(uuid4()), **kwargs}
    response = client.post("/agent/turn", json=payload)
    assert response.status_code == 200, response.text
    return response.json(), payload


START = {"latitude": 12.9, "longitude": 77.6}


@pytest.mark.parametrize(("scores", "expected", "nearby"), [
    ([0.3999], "awaiting_selection", False), ([0.40], "awaiting_selection", True),
    ([0.70], "awaiting_selection", True), ([0.7001], "route_ready", False),
    ([0.8, 0.8], "awaiting_selection", True), ([], "awaiting_selection", False),
    ([0.65] * 23, "awaiting_selection", True),
])
def test_score_branches(tmp_path, scores, expected, nearby):
    tools, model = Tools(scores), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        reply, _ = turn(client, str(uuid4()), text="Bus stop", coordinates=START)
    assert reply["status"] == expected
    assert any(isinstance(x, tuple) and x[0] == "nearby" for x in tools.calls) == nearby
    if nearby:
        assert len(reply["choices"]) == len(scores)
        assert "Reference" in reply["reply"]
    elif expected == "route_ready":
        assert tools.calls == ["local", ("route", "0"), "enrich"]


def test_resume_idempotency_stale_choices_and_followup(tmp_path):
    tools, model = Tools([0.65, 0.62]), Model()
    settings = Settings(checkpoint_path=str(tmp_path / "state.db"))
    session = str(uuid4())
    with TestClient(create_app(settings, tools, model)) as client:
        reply, _ = turn(client, session, text="Bus stop")
        assert reply["needsLocation"]
        assert not tools.calls and model.calls == 0
        offered, _ = turn(client, session, event="location", coordinates=START)
    with TestClient(create_app(settings, tools, model)) as client:
        turn(client, session, event="choice", choiceSetId="old", candidateId="0")
        assert tools.calls == ["local", ("nearby", ["0", "1"])]
        ready, payload = turn(client, session, text="the second one")
        assert ready["destination"]["id"] == "1"
        assert client.post("/agent/turn", json=payload).json() == ready
        repeated, _ = turn(client, session, text="repeat")
        distance, _ = turn(client, session, text="distance")
        other, _ = turn(client, str(uuid4()), text="Bus stop")
        assert repeated["reply"] == ready["reply"]
        assert "100 metres" in distance["reply"]
        assert other["route"] is None
    assert tools.calls == ["local", ("nearby", ["0", "1"]), ("route", "1"), "enrich"]


def test_rejected_weak_match_uses_external_once(tmp_path):
    tools, model = Tools([0.3]), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        offered, _ = turn(client, session, text="no")
        assert offered["choices"][0]["source"] == "openstreetmap"
        assert tools.calls == ["local", "external"]
        ready, _ = turn(client, session, text="yes")
        assert ready["status"] == "route_ready"


@pytest.mark.parametrize(("language", "arrival"), [("English", "reach"), ("Hindi", "पहुँच"), ("Kannada", "ತಲುಪುತ್ತೀರಿ")])
def test_localized_route_without_landmarks(tmp_path, language, arrival):
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), Tools([0.9]), Model())
    with TestClient(app) as client:
        ready, _ = turn(client, str(uuid4()), text="Bus stop", coordinates=START, language=language)
    assert arrival in ready["reply"]
    assert "100" not in ready["reply"]


def test_retry_enrichment_reuses_route(tmp_path):
    from bolchaal_agent.tools import ToolError

    class FlakyTools(Tools):
        async def get_route_landmarks(self, route):
            if "failed-enrichment" not in self.calls:
                self.calls.append("failed-enrichment")
                raise ToolError("landmarks")
            return await super().get_route_landmarks(route)

    tools = FlakyTools([0.9])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())
    with TestClient(app) as client:
        session = str(uuid4())
        initial, _ = turn(client, session, text="Bus stop", coordinates=START)
        assert initial["status"] == "route_ready" and initial["retryAvailable"]
        retried, _ = turn(client, session, event="retry")
        assert retried["route"]["geometry"] == initial["route"]["geometry"]
        assert retried["route"]["landmarkStatus"] == "available" and not retried["retryAvailable"]
        assert tools.calls.count(("route", "0")) == 1


def test_changed_destination_replaces_route(tmp_path):
    tools, model = Tools([0.9]), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        tools.scores = [0.5, 0.95]
        ready, _ = turn(client, session, text="Market")
        assert ready["destination"]["id"] == "1"
        assert tools.calls.count(("route", "0")) == tools.calls.count(("route", "1")) == 1


def test_new_misspelled_destination_takes_priority_over_old_choices(tmp_path):
    class SearchTools(Tools):
        async def search_destination(self, query, locality, source):
            self.queries.append(query)
            return await super().search_destination(query, locality, source)

    tools = SearchTools([0.6])
    tools.queries = []
    model = Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        session = str(uuid4())
        initial, _ = turn(client, session, text="Mall", coordinates=START)
        assert initial["status"] == "awaiting_selection"
        tools.scores = [0.9, 0.15]
        revised, _ = turn(client, session, text="take me to a meuseum")
    assert tools.queries == ["Mall", "meuseum"]
    assert revised["status"] == "route_ready"
    assert revised["choices"] == []


def test_chat_needs_no_location_and_keeps_conversation(tmp_path):
    class ChatModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, context=None):
            if text == "what can you do?":
                return Intent(action="help")
            if text == "thanks":
                assert context["recent"][-1]["user"] == "what can you do?"
                return Intent(action="chat", reply="Anytime!")
            return await super().interpret(text, choices, previous_query, language, context=context)

    tools = Tools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, ChatModel())
    with TestClient(app) as client:
        session = str(uuid4())
        help_reply, _ = turn(client, session, text="what can you do?")
        assert "landmarks" in help_reply["reply"] and not help_reply["needsLocation"]
        reply, _ = turn(client, session, text="thanks")
        assert reply["reply"] == "Anytime!"
    assert tools.calls == []


def test_discovery_waits_for_gps_then_returns_choices(tmp_path):
    class DiscoveryTools(Tools):
        async def discover_places(self, start):
            self.calls.append(("discover", start))
            return [Place(id="1", name="Library", source="bolchaal", **start)]

    tools = DiscoveryTools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())
    with TestClient(app) as client:
        session = str(uuid4())
        missing, _ = turn(client, session, text="which places can I go to?")
        assert missing["needsLocation"] and tools.calls == []
        offered, _ = turn(client, session, event="location", coordinates=START)
        assert offered["choices"][0]["name"] == "Library"
        assert tools.calls == [("discover", START)]
        ready, _ = turn(client, session, text="the first one")
        assert ready["destination"]["name"] == "Library"


def test_destination_isnt_a_landmark_in_spoken_directions():
    from bolchaal_agent.directions import directions

    route = Route(geometry=[START], distanceMeters=100, durationSeconds=20, steps=[], attribution="OSM",
                  landmarks=[
                      {"id": "stop", "name": "Siddapura Lake", "relevance": 1,
                       "distanceAlongRoute": 95, "distanceFromRoute": 0},
                      {"id": "shop", "name": "Corner Shop", "relevance": 1,
                       "distanceAlongRoute": 50, "distanceFromRoute": 0},
                  ])
    spoken = directions("English", "Siddapura Lake", route)
    assert "When you reach Corner Shop, keep going past it." in spoken
    assert "When you reach Siddapura Lake" not in spoken
    assert "reach Siddapura Lake" in spoken
    assert "metres" not in spoken
