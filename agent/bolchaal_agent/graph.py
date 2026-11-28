import re
from typing import TypedDict
from uuid import uuid4

from langgraph.graph import END, START, StateGraph

from .directions import directions, localized, route_cues
from .models import Place, Route, Turn
from .tools import ToolError, logger, trace_id


class State(TypedDict, total=False):
    turn: dict
    start: dict | None
    pending_text: str
    query: str
    locality: str
    choices: list[dict]
    choice_id: str
    destination: dict | None
    route: dict | None
    last_reply: str
    next: str
    status: str
    reply: str
    retry: str
    needs_location: bool
    history: list[dict]
    shown_ids: list[str]
    exclude_ids: list[str]
    continuation: bool
    navigation_active: bool
    navigation_distance: float
    passed_checkpoint_ids: list[str]
    announced_navigation_ids: list[str]
    off_route_count: int


def build_graph(tools, model, saver):
    def respond(reply, status="reply", **updates):
        return {"next": END, "status": status, "reply": reply, **updates}

    def message(state, en, hi, kn):
        return localized(state["turn"]["language"], en, hi, kn)

    def select(candidate):
        return {"next": "route", "destination": candidate, "choices": [], "choice_id": "",
                "route": None, "last_reply": "", "retry": ""}

    def offer(state, choices, refresh=True, discovery=False):
        names = []
        frequency = {}
        for choice in choices:
            for landmark in choice.get("nearby", []):
                frequency[landmark["id"]] = frequency.get(landmark["id"], 0) + 1
        for index, choice in enumerate(choices, 1):
            landmarks = sorted(choice.get("nearby", []), key=lambda item: frequency[item["id"]])
            near = ", ".join(item["name"] for item in landmarks)
            label = choice["name"]
            if near:
                label += message(state, f" near {near}", f", {near} के पास", f", {near} ಹತ್ತಿರ")
            detail = choice.get("locality") or (choice.get("address") if choice.get("source") == "openstreetmap" else None)
            if detail:
                label += f" ({detail})"
            names.append(f"{index}. {label}")
        count = len(choices)
        if discovery:
            prompt = message(state, "Here are a few places near you. Anywhere you'd like to go? ",
                             "आसपास की कुछ जगहें हैं। इनमें से कहीं चलें? ",
                             "ನಿಮ್ಮ ಹತ್ತಿರದ ಕೆಲವು ಸ್ಥಳಗಳು. ಇವುಗಳಲ್ಲಿ ಎಲ್ಲಿಗಾದರೂ ಹೋಗೋಣವೇ? ")
        else:
            prompt = message(state, f"I found {count} possible places. Which one did you mean? ",
                             f"{count} संभावित जगहें मिलीं। आपका मतलब कौन सी जगह है? ",
                             f"{count} ಸ್ಥಳಗಳು ಸಿಕ್ಕಿವೆ. ನೀವು ಯಾವ ಸ್ಥಳವನ್ನು ಉದ್ದೇಶಿಸಿದ್ದೀರಿ? ")
        return respond(prompt + " ".join(names), "awaiting_selection", choices=choices,
                       choice_id=str(uuid4()) if refresh else state["choice_id"], retry="")

    def need_location(state, text):
        return respond(message(state, "Share your location and I'll take it from there.",
                               "अपना स्थान बताइए, फिर मैं मदद करूँगा।",
                               "ನಿಮ್ಮ ಸ್ಥಳ ಹಂಚಿಕೊಳ್ಳಿ, ಮುಂದೆ ನಾನು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ."),
                       "missing_input", pending_text=text, needs_location=True)

    def new_search(query, locality="", *, exclude_ids=None, continuation=False):
        return {"next": "search", "query": query, "locality": locality,
                "route": None, "destination": None, "last_reply": "", "choices": [],
                "choice_id": "", "retry": "", "pending_text": "", "needs_location": False,
                "exclude_ids": exclude_ids or [], "shown_ids": (exclude_ids or []) if continuation else [],
                "continuation": continuation}

    def start_discovery(state, start, text):
        if start is None:
            return need_location(state, text)
        return {"next": "discover", "start": start, "pending_text": "",
                "needs_location": False, "retry": ""}

    async def begin(state):
        turn = Turn.model_validate(state["turn"])
        start = turn.coordinates.model_dump() if turn.coordinates else state.get("start")
        choices = state.get("choices") or []
        text = turn.text.strip()
        normalized = text.casefold().strip(" .!?")
        if turn.event == "navigation_start":
            if not state.get("route"):
                return respond(message(state, "Let's create a route first.", "पहले मार्ग बनाते हैं।",
                                       "ಮೊದಲು ಮಾರ್ಗವನ್ನು ರಚಿಸೋಣ."))
            return {"next": "navigation_start", "start": start}
        if turn.event == "navigation_update":
            if not state.get("navigation_active") or turn.coordinates is None:
                return respond("", "navigation_inactive")
            return {"next": "navigation_update", "start": start}
        if turn.event == "navigation_stop":
            return respond(message(state, "Navigation stopped.", "नेविगेशन रोक दिया गया।",
                                   "ನ್ಯಾವಿಗೇಶನ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ."),
                           navigation_active=False, off_route_count=0)
        if choices and any(not re.fullmatch(r"(?:node|way|relation):[0-9]+", item["id"]) for item in choices):
            return respond(message(state, "Let's look up that destination again.",
                                   "चलिए, उस जगह को फिर से खोजते हैं।",
                                   "ಆ ಸ್ಥಳವನ್ನು ಮತ್ತೆ ಹುಡುಕೋಣ."),
                           choices=[], choice_id="", retry="")
        if turn.event == "restore":
            return {"next": END}
        if turn.event == "retry" and state.get("retry"):
            return {"next": state["retry"], "start": start}
        if turn.event in {"choice", "confirm"} and (
            not choices or turn.choiceSetId != state.get("choice_id")
        ):
            return respond(message(state, "Choose from the current options.", "मौजूदा विकल्प चुनें।",
                                   "ಈಗಿನ ಆಯ್ಕೆಗಳಿಂದ ಆರಿಸಿ."))
        text = text or (state.get("pending_text", "") if turn.event == "location" else "")
        normalized = text.casefold().strip(" .!?")
        destination_request = re.fullmatch(
            r"(?:please )?(?:take me to|navigate to|directions to|go to)\s+(?:(?:a|an|the)\s+)?(.+)",
            text, re.IGNORECASE,
        )
        if destination_request or normalized in {"museum", "meuseum", "temple", "hospital"}:
            query = destination_request[1].strip(" .!?") if destination_request else text
            if start is None:
                return need_location(state, text) | {"choices": [], "choice_id": "", "retry": ""}
            area = re.fullmatch(r"(.+?)\s+in\s+(.+)", query, re.IGNORECASE)
            return new_search(area[1], area[2]) | {"start": start} if area else new_search(query) | {"start": start}
        if normalized in {
            "what are the nearby places i can go to", "which places can i go to",
            "what's nearby", "what is nearby", "what places are nearby",
        }:
            return start_discovery(state, start, text)
        if choices:
            ordinal = re.fullmatch(r"(?:option |the )?(\d+)(?:st|nd|rd|th)?(?: one)?", normalized)
            words = {"first": 1, "second": 2, "third": 3, "पहला": 1, "दूसरा": 2, "ಮೊದಲನೆಯದು": 1, "ಎರಡನೆಯದು": 2}
            number = int(ordinal[1]) if ordinal else words.get(normalized.removeprefix("the ").removesuffix(" one"))
            yes = turn.accepted is True or normalized in {"yes", "हाँ", "ಹೌದು"}
            no = turn.accepted is False or normalized in {"no", "नहीं", "ಇಲ್ಲ"}
            if no:
                return respond(message(state, "Tell me the place name or area.", "जगह या इलाका बताइए।",
                                       "ಸ್ಥಳದ ಹೆಸರು ಅಥವಾ ಪ್ರದೇಶ ತಿಳಿಸಿ."), choices=[], choice_id="")
            if 0 < (number or 0) <= len(choices):
                return select(choices[number - 1]) | {"start": start}
            if yes and len(choices) == 1:
                return select(choices[0]) | {"start": start}
            if turn.event == "choice":
                candidate = next((item for item in choices if item["id"] == turn.candidateId), None)
                return (select(candidate) | {"start": start}) if candidate else offer(state, choices, refresh=False)
            if yes or number is not None:
                return offer(state, choices, refresh=False)
            matches = [
                choice for choice in choices
                if normalized and (
                    normalized == choice["name"].casefold()
                    or any(normalized.removeprefix("the one near ") == item["name"].casefold()
                           for item in choice.get("nearby", []))
                )
            ]
            if len(matches) == 1:
                return select(matches[0]) | {"start": start}
            if len(matches) > 1:
                return offer(state, choices, refresh=False)
        if not text:
            return respond(message(state, "What would you like to do?", "आप क्या करना चाहेंगे?",
                                   "ನೀವು ಏನು ಮಾಡಲು ಬಯಸುತ್ತೀರಿ?"),
                           "missing_input", start=start, pending_text="", needs_location=False)
        if start is None and normalized in {"bus stop", "museum", "meuseum", "temple", "hospital"}:
            return need_location(state, text)
        return {"next": "interpret", "start": start, "pending_text": text, "needs_location": False}

    async def interpret(state):
        choices = state.get("choices") or []
        labels = [{
            "id": choice["id"], "name": choice["name"],
            "area": choice.get("locality") or choice.get("address"),
            "landmarks": [item["name"] for item in choice.get("nearby", [])],
        } for choice in choices]
        intent = await model.interpret(
            state["pending_text"], labels, state.get("query"), state["turn"]["language"],
            context={"recent": state.get("history", []),
                     "destination": (state.get("destination") or {}).get("name"),
                     "directions": state.get("last_reply") or None,
                     "routeReady": bool(state.get("route")),
                     "navigationActive": bool(state.get("navigation_active"))},
        )
        cleared = {"pending_text": ""}
        if intent is None:
            return respond(message(state, "I couldn't interpret that. Try again.", "फिर से कोशिश करें।",
                                   "ಮತ್ತೊಮ್ಮೆ ಪ್ರಯತ್ನಿಸಿ."), "recoverable_failure", retry="interpret")
        logger.info("[agent] intent trace=%s action=%s", trace_id.get(), intent.action)
        if intent.action == "start_navigation" and state.get("route"):
            return {"next": "navigation_start", **cleared}
        if intent.action == "select":
            candidate = next((choice for choice in choices if choice["id"] == intent.candidateId), None)
            if candidate:
                return select(candidate) | cleared
        if intent.action == "cancel":
            return respond(message(state, "Trip cancelled.", "यात्रा रद्द हुई।", "ಪ್ರಯಾಣ ರದ್ದಾಗಿದೆ."),
                           **cleared, choices=[], choice_id="", route=None, destination=None,
                           last_reply="", retry="", query="", locality="")
        if intent.action in {"repeat", "distance"}:
            if not state.get("route"):
                return respond(message(state, "Let's pick a place first. Where shall we go?",
                                       "पहले एक जगह चुनते हैं। कहाँ चलें?",
                                       "ಮೊದಲು ಒಂದು ಸ್ಥಳ ಆಯ್ಕೆ ಮಾಡೋಣ. ಎಲ್ಲಿಗೆ ಹೋಗೋಣ?"), **cleared)
            distance = round(state["route"]["distanceMeters"])
            reply = state["last_reply"] if intent.action == "repeat" else message(
                state, f"The original route was {distance} metres.", f"मूल मार्ग {distance} मीटर था।",
                f"ಮೂಲ ಮಾರ್ಗ {distance} ಮೀಟರ್ ಇತ್ತು.")
            return respond(reply, **cleared)
        if intent.action == "navigate" and intent.destination.strip():
            if state.get("start") is None:
                return need_location(state, state["pending_text"]) | {"choices": [], "choice_id": ""}
            return new_search(intent.destination.strip(), intent.locality.strip())
        if intent.action == "discover" and intent.destination.strip():
            if state.get("start") is None:
                return need_location(state, state["pending_text"]) | {"choices": [], "choice_id": ""}
            shown = list(dict.fromkeys([
                *state.get("shown_ids", []), *(choice["id"] for choice in choices),
            ]))
            return new_search(
                intent.destination.strip(), intent.locality.strip(),
                exclude_ids=shown, continuation=True,
            )
        if intent.action == "discover":
            return start_discovery(state, state.get("start"), state["pending_text"])
        if intent.action == "help":
            return respond(message(state,
                "I can find places nearby, guide you using local landmarks, or keep you company along the way. Where would you like to go?",
                "मैं पास की जगहें ढूँढ सकता हूँ, पहचान की जगहों से रास्ता बता सकता हूँ और सफ़र में बात कर सकता हूँ। कहाँ चलें?",
                "ಹತ್ತಿರದ ಸ್ಥಳಗಳನ್ನು ಹುಡುಕಬಹುದು, ಗುರುತುಗಳ ಮೂಲಕ ದಾರಿ ಹೇಳಬಹುದು, ಪ್ರಯಾಣದಲ್ಲಿ ಮಾತಾಡಬಹುದು. ಎಲ್ಲಿಗೆ ಹೋಗೋಣ?"), **cleared)
        if intent.reply and intent.action in {"chat", "clarify"}:
            return respond(intent.reply, **cleared)
        if intent.action == "select" and choices:
            return offer(state, choices, refresh=False) | cleared
        return respond(message(state, "What would you like to explore?", "आप कहाँ घूमना चाहेंगे?",
                               "ನೀವು ಯಾವ ಸ್ಥಳ ನೋಡಲು ಬಯಸುತ್ತೀರಿ?"), **cleared)

    async def discover(state):
        try:
            places = await tools.discover_places(state["start"])
        except ToolError:
            return respond(message(state, "I couldn't look up places nearby. Try again.",
                                   "पास की जगहें नहीं ढूँढ पाया। फिर कोशिश करें।",
                                   "ಹತ್ತಿರದ ಸ್ಥಳಗಳನ್ನು ಹುಡುಕಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."),
                           "recoverable_failure", retry="discover")
        if not places:
            return respond(message(state, "I don't have any places listed near here. Is there somewhere you'd like to try?",
                                   "यहाँ पास की कोई जगह मेरी सूची में नहीं है। कहीं और चलें?",
                                   "ಹತ್ತಿರದ ಸ್ಥಳಗಳು ನನ್ನ ಪಟ್ಟಿಯಲ್ಲಿಲ್ಲ. ಬೇರೆ ಎಲ್ಲಿಗಾದರೂ ಹೋಗೋಣವೇ?"),
                           choices=[], choice_id="", retry="")
        return offer(state, [place.model_dump() for place in places], discovery=True)

    async def search(state):
        try:
            places = await tools.search_destination(
                state["query"], state["locality"], state.get("start"), state.get("exclude_ids"),
            )
        except ToolError:
            return respond(message(state, "Place search is unavailable. Try again.", "खोज उपलब्ध नहीं है।",
                                   "ಸ್ಥಳ ಹುಡುಕಾಟ ಲಭ್ಯವಿಲ್ಲ."), "recoverable_failure", retry="search")
        logger.info("[agent] search_results trace=%s count=%s", trace_id.get(), len(places))
        if not places:
            if state.get("continuation"):
                return respond(message(state, "Those are all the ones I found nearby.",
                                       "आसपास मुझे बस यही मिले।",
                                       "ಹತ್ತಿರದಲ್ಲಿ ನನಗೆ ಸಿಕ್ಕಿದ್ದು ಇಷ್ಟೇ."), retry="")
            return respond(message(state, "I couldn't find that place. Try another name or area.",
                                   "वह जगह नहीं मिली। दूसरा नाम या इलाका बताइए।",
                                   "ಆ ಸ್ಥಳ ಸಿಗಲಿಲ್ಲ. ಇನ್ನೊಂದು ಹೆಸರು ಅಥವಾ ಪ್ರದೇಶ ತಿಳಿಸಿ."), retry="")
        if not state.get("continuation") and all(
            place.matchType == "category" for place in places
        ):
            category = state["query"]
            return respond(message(
                state,
                f"Which {category} do you want to go to? If you don't know the name, I can show you nearby options.",
                f"आप किस {category} जाना चाहते हैं? नाम नहीं पता हो तो मैं आसपास के विकल्प दिखा सकता हूँ।",
                f"ನೀವು ಯಾವ {category}ಗೆ ಹೋಗಬೇಕು? ಹೆಸರು ಗೊತ್ತಿಲ್ಲದಿದ್ದರೆ ಹತ್ತಿರದ ಆಯ್ಕೆಗಳನ್ನು ತೋರಿಸಬಹುದು.",
            ), choices=[], choice_id="", retry="")
        if len(places) == 1 and places[0].matchType != "category":
            return select(places[0].model_dump())
        place_rows = [place.model_dump() for place in places]
        return {"next": "nearby", "choices": place_rows,
                "shown_ids": list(dict.fromkeys([
                    *state.get("shown_ids", []), *(place["id"] for place in place_rows),
                ]))}

    async def nearby(state):
        choices = state["choices"]
        try:
            landmarks = await tools.get_nearby_landmarks([p["id"] for p in choices])
        except ToolError:
            return respond(message(state, "Landmarks are unavailable. Try again.", "पहचान स्थल उपलब्ध नहीं हैं।",
                                   "ಗುರುತು ಸ್ಥಳಗಳು ಲಭ್ಯವಿಲ್ಲ."), "recoverable_failure", retry="nearby")
        return offer(state, [p | {"nearby": [item.model_dump() for item in landmarks.get(p["id"], [])]}
                             for p in choices])

    async def route(state):
        try:
            result = await tools.calculate_route(state["start"], Place.model_validate(state["destination"]))
        except ToolError:
            return respond(message(state, "I couldn't calculate the route. Try again.", "मार्ग नहीं मिला।",
                                   "ಮಾರ್ಗ ಲೆಕ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ."), "recoverable_failure", retry="route")
        return {"next": "enrich", "route": result.model_dump()}

    async def enrich(state):
        result = Route.model_validate(state["route"])
        try:
            enriched = await tools.get_route_landmarks(result)
            result.landmarks = enriched.landmarks
        except ToolError:
            return {"next": "narrate", "retry": "enrich"}
        destination = state["destination"]
        result.landmarks = [
            landmark for landmark in result.landmarks
            if landmark.id != destination["id"]
            and landmark.name.casefold().strip() != destination["name"].casefold().strip()
        ]
        return {"next": "narrate", "route": result.model_dump() | {"landmarkStatus": enriched.landmarkStatus}, "retry": "enrich" if enriched.landmarkStatus == "unavailable" else ""}

    async def narrate(state):
        language = state["turn"]["language"]
        destination = state["destination"]["name"]
        route = Route.model_validate(state["route"])
        cues = route_cues(language, destination, route)
        reply = await model.narrate(destination, cues, language)
        reply = reply or directions(language, destination, route)
        question = message(
            state, " Should I start navigation now?", " क्या मैं अभी नेविगेशन शुरू करूँ?",
            " ನಾನು ಈಗ ನ್ಯಾವಿಗೇಶನ್ ಪ್ರಾರಂಭಿಸಲೇ?",
        )
        full_reply = reply + question
        return respond(full_reply, "route_ready", last_reply=full_reply,
                       navigation_active=False, navigation_distance=0,
                       passed_checkpoint_ids=[], announced_navigation_ids=[],
                       off_route_count=0)

    async def natural_navigation_reply(state, facts, fallback):
        generator = getattr(model, "navigation_cue", None)
        if generator:
            reply = await generator(facts, state["turn"]["language"])
            if reply:
                return reply
        return fallback

    async def navigation_start(state):
        route = Route.model_validate(state["route"])
        first_landmark = route.landmarks[0].name if route.landmarks else None
        first_step = next((step.instruction for step in route.steps
                           if step.type not in {"depart", "arrive"}), None)
        destination = state["destination"]["name"]
        facts = {"event": "navigation_started", "destination": destination,
                 "nextLandmark": first_landmark, "nextManeuver": first_step}
        fallback = message(
            state,
            f"Let's start toward {destination}. " +
            (f"Continue toward {first_landmark}." if first_landmark else (first_step or "Continue on the route.")),
            f"चलिए {destination} की ओर शुरू करते हैं। " +
            (f"{first_landmark} की ओर बढ़ें।" if first_landmark else "मार्ग पर आगे बढ़ें।"),
            f"{destination} ಕಡೆಗೆ ಹೊರಡೋಣ. " +
            (f"{first_landmark} ಕಡೆಗೆ ಮುಂದುವರಿಯಿರಿ." if first_landmark else "ಮಾರ್ಗದಲ್ಲಿ ಮುಂದುವರಿಯಿರಿ."),
        )
        reply = await natural_navigation_reply(state, facts, fallback)
        return respond(reply, "navigation_active", navigation_active=True,
                       navigation_distance=0, passed_checkpoint_ids=[],
                       announced_navigation_ids=["navigation_started"],
                       off_route_count=0, last_reply=reply)

    async def navigation_update(state):
        turn = Turn.model_validate(state["turn"])
        try:
            progress = await tools.navigation_progress(
                state["route"], turn.coordinates.model_dump(), accuracy=turn.accuracy,
                previous_distance=state.get("navigation_distance", 0),
                passed_ids=state.get("passed_checkpoint_ids", []),
                announced_ids=state.get("announced_navigation_ids", []),
            )
        except ToolError:
            return respond("", "navigation_active", retry="navigation_update")
        updates = {
            "navigation_distance": progress.distanceAlongRoute,
            "passed_checkpoint_ids": progress.passedIds,
            "off_route_count": state.get("off_route_count", 0) + 1 if progress.offRoute else 0,
        }
        announced_base = list(state.get("announced_navigation_ids", []))
        if not progress.offRoute:
            # Permit a new warning if the user returns to the route and later
            # deviates again. Other checkpoint announcements remain one-shot.
            announced_base = [event_id for event_id in announced_base if event_id != "off_route"]
        # A single inaccurate GPS fix should not tell a walking user that they
        # left the route. Require two consecutive reliable off-route results.
        if progress.offRoute and updates["off_route_count"] < 2:
            return respond("", "navigation_active", **updates,
                           announced_navigation_ids=announced_base)
        if not progress.shouldSpeak:
            return respond("", "navigation_active", **updates,
                           announced_navigation_ids=announced_base)
        facts = progress.model_dump()
        next_name = (progress.nextLandmark or {}).get("name")
        passed_name = (progress.newlyPassed[-1].get("name") if progress.newlyPassed else None)
        instruction = (progress.nextManeuver or {}).get("instruction")
        checkpoint_instruction = (progress.checkpointManeuver or {}).get("instruction")
        if progress.arrived:
            fallback = message(state, f"You have reached {state['destination']['name']}. Navigation is complete.",
                               f"आप {state['destination']['name']} पहुँच गए हैं। नेविगेशन पूरा हुआ।",
                               f"ನೀವು {state['destination']['name']} ತಲುಪಿದ್ದೀರಿ. ನ್ಯಾವಿಗೇಶನ್ ಪೂರ್ಣಗೊಂಡಿದೆ.")
        elif progress.offRoute:
            fallback = message(state, "You seem to be off the route. Please return toward the marked route.",
                               "आप मार्ग से बाहर लग रहे हैं। चिह्नित मार्ग की ओर लौटें।",
                               "ನೀವು ಮಾರ್ಗದಿಂದ ಹೊರಗಿರುವಂತೆ ಕಾಣುತ್ತಿದೆ. ಗುರುತಿಸಿದ ಮಾರ್ಗಕ್ಕೆ ಮರಳಿ.")
        elif passed_name:
            onward = f" Then continue toward {next_name}." if next_name else ""
            fallback = message(
                state,
                f"You have passed {passed_name}. {checkpoint_instruction or instruction or 'Keep going.'}{onward}",
                f"आप {passed_name} पार कर चुके हैं। " +
                (checkpoint_instruction or instruction or "आगे बढ़ें।") +
                (f" फिर {next_name} की ओर बढ़ें।" if next_name else ""),
                f"ನೀವು {passed_name} ದಾಟಿದ್ದೀರಿ. " +
                (checkpoint_instruction or instruction or "ಮುಂದುವರಿಯಿರಿ.") +
                (f" ಆದರ ನಂತರ {next_name} ಕಡೆಗೆ ಮುಂದುವರಿಯಿರಿ." if next_name else ""),
            )
        elif next_name:
            fallback = message(
                state,
                f"You should see {next_name} ahead." +
                (f" At {next_name}, {checkpoint_instruction}." if checkpoint_instruction else ""),
                f"आगे {next_name} दिखाई देगा।" +
                (f" {next_name} पर, {checkpoint_instruction}." if checkpoint_instruction else ""),
                f"ಮುಂದೆ {next_name} ಕಾಣುತ್ತದೆ." +
                (f" {next_name} ಬಳಿ, {checkpoint_instruction}." if checkpoint_instruction else ""),
            )
        else:
            fallback = instruction or message(state, "Continue on the route.", "मार्ग पर आगे बढ़ें।", "ಮಾರ್ಗದಲ್ಲಿ ಮುಂದುವರಿಯಿರಿ.")
        reply = await natural_navigation_reply(state, facts, fallback)
        announced = list(dict.fromkeys([*announced_base, progress.eventId]))
        return respond(reply, "arrived" if progress.arrived else "navigation_active",
                       **updates, navigation_active=not progress.arrived,
                       announced_navigation_ids=announced, last_reply=reply)

    def transition(node_name):
        def next_node(state):
            logger.info("[agent] transition trace=%s node=%s next=%s", trace_id.get(), node_name, state["next"])
            return state["next"]
        return next_node

    def log_node(name, node):
        async def run(state):
            updates = await node(state)
            logger.debug("[agent] node_result trace=%s node=%s updates=%r", trace_id.get(), name, updates)
            if updates.get("next") == END and updates.get("reply"):
                text = state.get("pending_text") or state["turn"].get("text")
                if text:
                    updates["history"] = ([*state.get("history", []), {
                        "user": text, "assistant": updates["reply"][:600],
                    }])[-4:]
            return updates
        return run

    graph = StateGraph(State)
    for name, node in {"begin": begin, "interpret": interpret, "search": search, "nearby": nearby,
                       "discover": discover, "route": route, "enrich": enrich, "narrate": narrate,
                       "navigation_start": navigation_start, "navigation_update": navigation_update}.items():
        graph.add_node(name, log_node(name, node))
        graph.add_conditional_edges(name, transition(name))
    graph.add_edge(START, "begin")
    return graph.compile(checkpointer=saver)
