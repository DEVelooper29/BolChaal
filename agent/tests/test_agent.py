import json
import sqlite3
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.models import Enrichment, Intent, Landmark, NavigationProgress, Place, Route


class Model:
    def __init__(self):
        self.calls = 0

    async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
        self.calls += 1
        if text == "repeat":
            return Intent(responseLanguage=language, action="repeat")
        if text == "distance":
            return Intent(responseLanguage=language, action="distance")
        destinations = {
            "take me to a meuseum": "meuseum",
            "I want to go to Siddhapura bus stop": "Siddhapura bus stop",
            "mujhe siddhapura bustop jaan hai": "siddhapura bustop",
            "Mujhe Siddhapura bus stop jaana hai": "Siddhapura bus stop",
        }
        if text == "which places can I go to?":
            return Intent(responseLanguage=language, action="discover")
        if text in {"take me to malls near me", "malls near me"}:
            return Intent(responseLanguage=language, action="discover", destination="mall")
        return Intent(responseLanguage=language, action="navigate", destination=destinations.get(text, text))

    async def narrate(self, *_):
        return None


class Tools:
    def __init__(self, scores):
        self.scores = scores
        self.calls = []

    async def search_destination(self, query, locality, start=None, exclude=None):
        self.calls.append("local")
        return [Place(id=f"node:{i}", name=f"Stop {i}", latitude=12.9, longitude=77.6,
                      matchScore=score, source="bolchaal")
                for i, score in enumerate(self.scores)]

    async def get_nearby_landmarks(self, ids):
        self.calls.append(("nearby", ids))
        return {i: [Landmark(id=i, name="City Library", relevance=1, distanceMeters=40)] for i in ids}

    async def calculate_route(self, start, destination):
        self.calls.append(("route", destination.id))
        return Route(geometry=[start], distanceMeters=100, durationSeconds=20, steps=[], attribution="OSM")

    async def get_route_landmarks(self, route, personal_preferences=None):
        self.calls.append("enrich")
        return Enrichment(landmarks=[], landmarkStatus="available")


def turn(client, session, **kwargs):
    payload = {"sessionId": session, "turnId": str(uuid4()), **kwargs}
    response = client.post("/agent/turn", json=payload)
    assert response.status_code == 200, response.text
    return response.json(), payload


START = {"latitude": 12.9, "longitude": 77.6}


@pytest.mark.parametrize(("scores", "expected", "nearby"), [
    ([0.84], "route_ready", True),
    ([0.92, 0.91], "awaiting_selection", True),
    ([], "reply", False),
])
def test_backend_ranked_result_branches(tmp_path, scores, expected, nearby):
    tools, model = Tools(scores), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        reply, _ = turn(client, str(uuid4()), text="Bus stop", coordinates=START)
    assert reply["status"] == expected
    assert any(isinstance(x, tuple) and x[0] == "nearby" for x in tools.calls) == nearby
    if expected == "awaiting_selection":
        assert len(reply["choices"]) == len(scores)
        assert "City Library" in reply["reply"]
    elif expected == "route_ready":
        assert tools.calls == ["local", ("nearby", ["node:0"]), ("route", "node:0"), "enrich"]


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
        turn(client, session, event="choice", choiceSetId="old", candidateId="node:0")
        assert tools.calls == ["local", ("nearby", ["node:0", "node:1"])]
        ready, payload = turn(client, session, text="the second one")
        assert ready["destination"]["id"] == "node:1"
        assert client.post("/agent/turn", json=payload).json() == ready
        repeated, _ = turn(client, session, text="repeat")
        distance, _ = turn(client, session, text="distance")
        other, _ = turn(client, str(uuid4()), text="Bus stop")
        assert repeated["reply"] == ready["reply"]
        assert "100 metres" in distance["reply"]
        assert other["route"] is None
    assert tools.calls == ["local", ("nearby", ["node:0", "node:1"]), ("route", "node:1"), "enrich"]


def test_no_match_does_not_call_an_external_tool(tmp_path):
    tools = Tools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())
    with TestClient(app) as client:
        reply, _ = turn(client, str(uuid4()), text="Bus stop", coordinates=START)
        assert reply["status"] == "reply" and reply["choices"] == []
    assert tools.calls == ["local"]


@pytest.mark.parametrize(("language", "expected"), [("English", "Your route is ready"), ("Hindi", "रास्ता"), ("Kannada", "ಮಾರ್ಗ")])
def test_localized_route_without_landmarks(tmp_path, language, expected):
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), Tools([0.9]), Model())
    with TestClient(app) as client:
        response, _ = turn(client, str(uuid4()), text="Bus stop", coordinates=START, language=language)
    assert expected in response["reply"]
    assert "100" not in response["reply"]


def test_retry_enrichment_reuses_route(tmp_path):
    from bolchaal_agent.tools import ToolError

    class FlakyTools(Tools):
        async def get_route_landmarks(self, route, personal_preferences=None):
            if "failed-enrichment" not in self.calls:
                self.calls.append("failed-enrichment")
                raise ToolError("landmarks")
            return await super().get_route_landmarks(route, personal_preferences)

    tools = FlakyTools([0.9])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())
    with TestClient(app) as client:
        session = str(uuid4())
        initial, _ = turn(client, session, text="Bus stop", coordinates=START)
        assert initial["status"] == "route_ready" and initial["retryAvailable"]
        retried, _ = turn(client, session, event="retry")
        assert retried["route"]["geometry"] == initial["route"]["geometry"]
        assert retried["route"]["landmarkStatus"] == "available" and not retried["retryAvailable"]
        assert tools.calls.count(("route", "node:0")) == 1


def test_changed_destination_replaces_route(tmp_path):
    tools, model = Tools([0.9]), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        tools.scores = [0.95]
        tools.calls.clear()
        ready, _ = turn(client, session, text="Market")
        assert ready["destination"]["id"] == "node:0"
        assert tools.calls.count(("route", "node:0")) == 1


@pytest.mark.parametrize(("event", "status"), [("navigation_stop", "reply"), ("navigation_update", "arrived")])
def test_restore_clears_legacy_terminal_route(tmp_path, event, status):
    class LegacyTools(Tools):
        async def calculate_route(self, start, destination):
            route = await super().calculate_route(start, destination)
            return Route.model_validate(route.model_dump() | {"routeId": str(uuid4())})

    db_path = tmp_path / "state.db"
    settings = Settings(checkpoint_path=str(db_path))
    session = str(uuid4())
    with TestClient(create_app(settings, LegacyTools([0.9]), Model())) as client:
        ready, _ = turn(client, session, text="Bus stop", coordinates=START)
        preview, _ = turn(client, session, event="restore")
        assert preview["route"] == ready["route"]
    with sqlite3.connect(db_path) as db:
        db.execute("INSERT INTO turn_replies VALUES (?, ?, ?, ?)", (
            f"guest:{session}", str(uuid4()), json.dumps({"event": event}),
            json.dumps(ready | {"status": status}),
        ))
    with TestClient(create_app(settings, LegacyTools([0.9]), Model())) as client:
        for _ in range(2):
            restored, _ = turn(client, session, event="restore")
            assert restored["route"] is None and restored["destination"] is None



def test_route_can_start_from_conversation_and_live_updates_are_event_driven(tmp_path):
    class NavigationModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text.casefold() == "yes":
                return Intent(responseLanguage=language, action="start_navigation")
            return await super().interpret(text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context)

        async def navigation_cue(self, facts, language):
            pytest.fail("Arrival and landmark cues must use deterministic guidance, not the language model")

    class NavigationTools(Tools):
        async def calculate_route(self, start, destination):
            self.calls.append(("route", destination.id))
            return Route(
                geometry=[start, {"latitude": 12.9, "longitude": 77.601}],
                distanceMeters=108, durationSeconds=90, steps=[], attribution="OSM",
                snappedDestination={"latitude": 12.9, "longitude": 77.601},
            )

        async def navigation_progress(self, route, current, **kwargs):
            self.calls.append(("progress", current["longitude"]))
            return NavigationProgress(
                distanceAlongRoute=108, remainingDistance=0, distanceFromRoute=0,
                passedIds=[], event="arrived", eventId="arrived", shouldSpeak=True,
                arrived=True, offRoute=False,
            )

    tools = NavigationTools([0.9])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, NavigationModel())
    with TestClient(app) as client:
        session = str(uuid4())
        ready, _ = turn(client, session, text="Bus stop", coordinates=START)
        assert ready["status"] == "route_ready"
        assert "start navigation" in ready["reply"].casefold()

        started, _ = turn(client, session, text="yes")
        assert started["status"] == "navigation_active"
        assert started["reply"] == "Let's go to Stop 0."

        arrived, _ = turn(
            client, session, event="navigation_update",
            coordinates={"latitude": 12.9, "longitude": 77.601}, accuracy=5,
        )
        assert arrived["status"] == "arrived"
        assert arrived["navigationEvent"] == "arrived"
        assert arrived["reply"] == "You have reached Stop 0. Navigation is complete."
        assert arrived["speechSegments"] == [arrived["reply"]]
        assert arrived["route"] is None and arrived["destination"] is None
        restored, _ = turn(client, session, event="restore")
        assert restored["route"] is None and restored["destination"] is None
        assert restored["status"] == "journey_complete"
        assert ("progress", 77.601) in tools.calls


def test_question_during_navigation_preserves_the_active_trip(tmp_path):
    class CompanionModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "yes":
                return Intent(responseLanguage=language, action="start_navigation")
            if text == "what is that restaurant?":
                assert context["navigationActive"] is True
                return Intent(responseLanguage=language, action="chat", reply="It is a restaurant along our current route.")
            return await super().interpret(text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context)

        async def navigation_cue(self, facts, language):
            return f"cue:{facts['event']}"

    app = create_app(
        Settings(checkpoint_path=str(tmp_path / "state.db")), Tools([0.9]), CompanionModel(),
    )
    with TestClient(app) as client:
        session = str(uuid4())
        ready, _ = turn(client, session, text="Bus stop", coordinates=START)
        started, _ = turn(client, session, text="yes")
        answer, _ = turn(client, session, text="what is that restaurant?")

    assert ready["route"] is not None
    assert started["status"] == "navigation_active"
    assert answer["status"] == "navigation_active"
    assert answer["route"]["distanceMeters"] == ready["route"]["distanceMeters"]
    assert answer["destination"]["id"] == ready["destination"]["id"]


def test_new_misspelled_destination_takes_priority_over_old_choices(tmp_path):
    class SearchTools(Tools):
        async def search_destination(self, query, locality, start=None, exclude=None):
            self.queries.append(query)
            return await super().search_destination(query, locality, start, exclude)

    tools = SearchTools([0.9, 0.87])
    tools.queries = []
    model = Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        session = str(uuid4())
        initial, _ = turn(client, session, text="Mall", coordinates=START)
        assert initial["status"] == "awaiting_selection"
        tools.scores = [0.9]
        revised, _ = turn(client, session, text="take me to a meuseum")
    assert tools.queries == ["Mall", "meuseum"]
    assert revised["status"] == "route_ready"
    assert revised["choices"] == []


class DestinationRecordingTools(Tools):
    def __init__(self, scores):
        super().__init__(scores)
        self.queries = []

    async def search_destination(self, query, locality, start=None, exclude=None):
        self.queries.append(query)
        return await super().search_destination(query, locality, start, exclude)


@pytest.mark.parametrize(("text", "language", "expected_query"), [
    ("I want to go to Siddhapura bus stop", "English", "Siddhapura bus stop"),
    ("mujhe siddhapura bustop jaan hai", "Hindi", "siddhapura bustop"),
    ("Mujhe Siddhapura bus stop jaana hai", "Hindi", "Siddhapura bus stop"),
])
def test_natural_english_and_romanized_hindi_commands_search_the_place_name(
    tmp_path, text, language, expected_query,
):
    tools, model = DestinationRecordingTools([]), Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        reply, _ = turn(
            client, str(uuid4()), text=text, language=language,
            autoDetectLanguage=False, coordinates=START,
        )

    assert reply["status"] == "reply"
    assert tools.queries == [expected_query]
    assert model.calls == 1


def test_hindi_route_keeps_canonical_names_but_displays_and_speaks_devanagari(tmp_path):
    class HindiModel(Model):
        async def transliterate_names(self, names):
            return {
                name: "सिद्धापुरा बस स्टॉप" if "Stop" in name else name
                for name in names
            }

    tools = Tools([0.9])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, HindiModel())
    with TestClient(app) as client:
        session = str(uuid4())
        ready, _ = turn(
            client, session, text="Siddapura Bus Stop", language="Hindi",
            coordinates=START,
        )
        distance, _ = turn(client, session, text="distance", language="Hindi")
        started, _ = turn(
            client, session, event="navigation_start", language="Hindi",
            coordinates=START,
        )

    assert ready["destination"]["name"] == "Stop 0"
    assert ready["destination"]["displayName"] == "सिद्धापुरा बस स्टॉप"
    assert "एक सौ" in distance["reply"]
    assert "Stop 0" not in started["reply"]
    assert "सिद्धापुरा बस स्टॉप" in started["reply"]


def test_chat_needs_no_location_and_keeps_conversation(tmp_path):
    class ChatModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "what can you do?":
                return Intent(responseLanguage=language, action="help")
            if text == "thanks":
                assert context["recent"][-1]["user"] == "what can you do?"
                return Intent(responseLanguage=language, action="chat", reply="Anytime!")
            return await super().interpret(text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context)

    tools = Tools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, ChatModel())
    with TestClient(app) as client:
        session = str(uuid4())
        help_reply, _ = turn(client, session, text="what can you do?")
        assert "landmarks" in help_reply["reply"] and not help_reply["needsLocation"]
        reply, _ = turn(client, session, text="thanks")
        assert reply["reply"] == "Anytime!"
    assert tools.calls == []


def test_trip_questions_receive_destination_references_and_landmark_distance(tmp_path):
    class TripTools(Tools):
        async def get_route_landmarks(self, route, personal_preferences=None):
            self.calls.append("enrich")
            return Enrichment(landmarks=[{
                "id": "node:88", "name": "Clock Tower", "distanceAlongRoute": 60,
                "distanceFromRoute": 3, "relevance": 1,
            }], landmarkStatus="available")

    class TripModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "where is it?":
                trip = context["trip"]
                assert trip["destination"]["nearby"][0]["name"] == "City Library"
                assert trip["nextLandmark"] == {
                    "name": "Clock Tower", "category": None, "distanceMeters": 60,
                }
                return Intent(responseLanguage=language, action="chat", reply="It is near City Library, and Clock Tower is 60 metres ahead.")
            return await super().interpret(text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context)

    app = create_app(
        Settings(checkpoint_path=str(tmp_path / "state.db")), TripTools([0.9]), TripModel(),
    )
    with TestClient(app) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        answer, _ = turn(client, session, text="where is it?")
        distance, _ = turn(client, session, text="how far is this landmark?")
    assert "City Library" in answer["reply"]
    assert "Clock Tower is about 60 metres" in distance["reply"]


def test_approaching_landmark_does_not_introduce_following_landmark_before_crossing(tmp_path):
    class LandmarkTools(Tools):
        async def get_route_landmarks(self, route, personal_preferences=None):
            self.calls.append("enrich")
            return Enrichment(landmarks=[
                {"id": "node:10", "name": "Junction", "distanceAlongRoute": 40,
                 "distanceFromRoute": 2, "relevance": 1},
                {"id": "node:11", "name": "Clock Tower", "distanceAlongRoute": 220,
                 "distanceFromRoute": 2, "relevance": 1},
            ], landmarkStatus="available")

        async def navigation_progress(self, route, current, **kwargs):
            return NavigationProgress(
                distanceAlongRoute=35, remainingDistance=65, distanceFromRoute=0,
                passedIds=[], event="checkpoint_approaching",
                eventId="landmark:node:10:approaching", shouldSpeak=True,
                nextLandmark={"id": "node:10", "name": "Junction", "distanceAlongRoute": 40},
                followingLandmark={"id": "node:11", "name": "Clock Tower", "distanceAlongRoute": 220},
                directionsToFollowingLandmark=[],
                followingNeedsEarlyCue=True,
                additionalEventIds=[],
            )

    class CueModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "yes":
                return Intent(responseLanguage=language, action="start_navigation")
            return await super().interpret(text, choices, previous_query, language, auto_detect_language=auto_detect_language, context=context)

        async def navigation_cue(self, facts, language):
            pytest.fail("Arrival and landmark cues must use deterministic guidance, not the language model")

    app = create_app(
        Settings(checkpoint_path=str(tmp_path / "state.db")), LandmarkTools([0.9]), CueModel(),
    )
    with TestClient(app) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        turn(client, session, text="yes")
        update, _ = turn(
            client, session, event="navigation_update",
            coordinates={"latitude": 12.9, "longitude": 77.6003}, accuracy=3, speed=5,
        )
    assert len(update["speechSegments"]) == 1
    assert update["navigationEvent"] == "checkpoint_approaching"
    assert update["landmarkDeadline"] == 40
    assert update["speechSegments"][0] == update["reply"]
    assert "Junction" in update["reply"]
    assert "Clock Tower" not in update["reply"]
    assert "passed" not in update["reply"].casefold()


@pytest.mark.parametrize("text", ["take me to malls near me", "malls near me"])
def test_nearby_mall_requests_use_model_category(tmp_path, text):
    tools = DestinationRecordingTools([0.9, 0.87])
    model = Model()
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, model)
    with TestClient(app) as client:
        result, _ = turn(client, str(uuid4()), text=text, coordinates=START)
    assert result["status"] == "awaiting_selection"
    assert tools.queries == ["mall"]
    assert model.calls == 1


def test_discovery_waits_for_gps_then_returns_choices(tmp_path):
    class DiscoveryTools(Tools):
        async def discover_places(self, start):
            self.calls.append(("discover", start))
            return [Place(id="node:1", name="Library", source="bolchaal", **start)]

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


def test_llm_can_continue_current_category_without_phrase_matching(tmp_path):
    class ContinuationModel(Model):
        async def interpret(self, text, choices, previous_query, language, *, auto_detect_language=False, context=None):
            if text == "take me to mall":
                return Intent(responseLanguage=language, action="navigate", destination="mall")
            assert previous_query == "mall"
            return Intent(responseLanguage=language, action="discover", destination="mall")

    class CategoryTools(Tools):
        async def search_destination(self, query, locality, start=None, exclude=None):
            self.calls.append(("search", query, exclude or []))
            places = [
                Place(id=f"node:{i}", name=f"Mall {i}", latitude=12.9,
                      longitude=77.6 + i / 1000, matchScore=1,
                      matchType="category", category="mall", source="bolchaal")
                for i in range(1, 5)
            ]
            remaining = [place for place in places if place.id not in (exclude or [])]
            return remaining[:2]

    tools = CategoryTools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, ContinuationModel())
    with TestClient(app) as client:
        session = str(uuid4())
        first, _ = turn(client, session, text="take me to mall", coordinates=START)
        assert first["status"] == "awaiting_selection"
        assert [choice["id"] for choice in first["choices"]] == ["node:1", "node:2"]
        more, _ = turn(client, session, text="surely there must be different ones")
        assert [choice["id"] for choice in more["choices"]] == ["node:3", "node:4"]
    searches = [call for call in tools.calls if isinstance(call, tuple) and call[0] == "search"]
    assert searches[1] == ("search", "mall", ["node:1", "node:2"])


@pytest.mark.parametrize("fail", [False, True])
def test_persistent_deviation_reroutes_with_preferences_and_preserves_journey(tmp_path, fail):
    from bolchaal_agent.tools import ToolError

    class ReroutingTools(Tools):
        def __init__(self):
            super().__init__([0.95])
            self.routes = []
            self.preferences = []
            self.off_route = False
            self.passed = []

        async def calculate_route(self, start, destination, travel_mode=None):
            self.routes.append((start, destination.id, travel_mode))
            if fail and len(self.routes) > 1:
                raise ToolError("/api/routes")
            return Route(geometry=[start, {"latitude": 12.91, "longitude": 77.61}],
                         distanceMeters=500, durationSeconds=100, steps=[], attribution="OSM",
                         routeId=f"route-{len(self.routes)}", travelMode=travel_mode or "walking",
                         snappedDestination={"latitude": 12.91, "longitude": 77.61})

        async def get_route_landmarks(self, route, personal_preferences=None):
            self.preferences.append(personal_preferences)
            return Enrichment(landmarks=[], landmarkStatus="available")

        async def navigation_progress(self, route, current, **kwargs):
            return NavigationProgress(distanceAlongRoute=80, remainingDistance=420,
                distanceFromRoute=80 if self.off_route else 0, passedIds=["node:88"],
                event="off_route" if self.off_route else "progress", offRoute=self.off_route,
                shouldSpeak=self.off_route, eventId="off_route" if self.off_route else None)

    tools = ReroutingTools()
    model = Model()
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "reroute.db")), tools, model)) as client:
        session = str(uuid4())
        ready, _ = turn(client, session, text="Bus stop", coordinates=START,
                        personalPreferences={"node:99": 0.15})
        turn(client, session, event="navigation_start")
        turn(client, session, event="navigation_update", coordinates=START, accuracy=5)
        tools.off_route = True
        deviation = {"latitude": 12.901, "longitude": 77.601}
        first, _ = turn(client, session, event="navigation_update", coordinates=deviation, accuracy=5)
        assert first["route"]["routeId"] == ready["route"]["routeId"]
        assert len(tools.routes) == 1
        # Returning to the route clears the confirmation streak.
        tools.off_route = False
        turn(client, session, event="navigation_update", coordinates=START, accuracy=5)
        tools.off_route = True
        turn(client, session, event="navigation_update", coordinates=deviation, accuracy=5)
        assert len(tools.routes) == 1
        second, _ = turn(client, session, event="navigation_update", coordinates=deviation, accuracy=5)
        assert len(tools.routes) == 2 and tools.routes[-1] == (deviation, "node:0", "walking")
        assert second["destination"]["id"] == ready["destination"]["id"]
        assert second["status"] == "navigation_active"
        assert second["journeyReachedLandmarkIds"] == ["node:88"]
        assert second["journeyDistanceMeters"] == 80
        assert second["navigationEvent"] == ("reroute_failed" if fail else "rerouted")
        assert second["route"]["routeId"] == ("route-1" if fail else "route-2")
        if not fail:
            assert tools.preferences[-1] == {"node:99": 0.15}
        turn(client, session, event="navigation_update", coordinates=deviation, accuracy=5)
        turn(client, session, event="navigation_update", coordinates=deviation, accuracy=5)
        assert len(tools.routes) == 2  # cooldown/backoff suppresses immediate repeats
        assert model.calls == 1


def test_local_navigation_completion_clears_checkpoint_route(tmp_path):
    with TestClient(create_app(Settings(checkpoint_path=str(tmp_path / "complete.db")), Tools([0.95]), Model())) as client:
        session = str(uuid4())
        turn(client, session, text="Bus stop", coordinates=START)
        turn(client, session, event="navigation_start")
        completed, _ = turn(client, session, event="navigation_complete", coordinates=START)
        assert completed["status"] == "journey_complete"
        assert completed["route"] is None and completed["destination"] is None
        restored, _ = turn(client, session, event="restore")
        assert restored["route"] is None
        inactive, _ = turn(client, session, event="navigation_update", coordinates=START)
        assert inactive["status"] == "navigation_inactive"


def test_external_singleton_requires_confirmation_before_routing(tmp_path):
    class ExternalTools(Tools):
        async def search_destination(self, query, locality, start=None, exclude=None):
            self.calls.append("external")
            return [Place(id="way:321", name="Cubbon Park", latitude=12.976,
                          longitude=77.592, source="openstreetmap", matchType="external",
                          address="Cubbon Park, Bengaluru, India")]

    tools = ExternalTools([])
    app = create_app(Settings(checkpoint_path=str(tmp_path / "state.db")), tools, Model())
    with TestClient(app) as client:
        session = str(uuid4())
        offered, _ = turn(client, session, text="Cubbon Park", coordinates=START)
        assert offered["status"] == "awaiting_selection"
        assert "Cubbon Park, Bengaluru, India" in offered["reply"]
        assert tools.calls == ["external"]
        ready, _ = turn(client, session, text="the first one")
        assert ready["status"] == "route_ready"
        assert ready["destination"]["id"] == "way:321"
    assert tools.calls == ["external", ("route", "way:321"), "enrich"]
