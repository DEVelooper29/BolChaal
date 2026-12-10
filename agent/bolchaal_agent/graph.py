import asyncio
import re
from time import perf_counter
from typing import TypedDict
from uuid import uuid4

from langgraph.graph import END, START, StateGraph

from .directions import localized
from .language import CredentialError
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
    speech_segments: list[str]
    navigation_event: str
    landmark_deadline: float | None
    credential_warning: str


def build_graph(tools, model, saver):
    def respond(reply, status="reply", *, speech_segments=None, navigation_event="", **updates):
        return {"next": END, "status": status, "reply": reply,
                "speech_segments": speech_segments or [],
                "navigation_event": navigation_event, **updates}

    def allowed_place_names(state):
        names = []
        destination = state.get("destination")
        if isinstance(destination, dict) and destination.get("name"):
            names.append(str(destination["name"]))
        for choice in state.get("choices") or []:
            if choice.get("name"):
                names.append(str(choice["name"]))
            names.extend(str(item.get("name")) for item in choice.get("nearby") or [] if item.get("name"))
        route = state.get("route") or {}
        names.extend(str(item.get("name")) for item in route.get("landmarks") or [] if item.get("name"))
        names.extend(str(item.get("name")) for item in route.get("steps") or [] if item.get("name"))
        return list(dict.fromkeys(names))

    def response_matches_language(state, value):
        language = state["turn"]["language"]
        validator = getattr(model, "_matches_response_language", None)
        if validator:
            try:
                return validator(value, language, allowed_place_names(state))
            except TypeError:
                return validator(value, language)
        has_devanagari = bool(re.search(r"[\u0900-\u097F]", value))
        return has_devanagari if language == "Hindi" else not has_devanagari

    async def localize_text(state, text):
        language = state["turn"]["language"]
        if language == "English":
            return text
        translator = getattr(model, "localize", None)
        if translator:
            try:
                translated = await translator(text, language)
                if translated and response_matches_language(state, translated):
                    return translated
            except CredentialError:
                logger.warning("[agent] static_localization_unavailable language=%s", language)
        return "इस समय एक समस्या आई है। कृपया फिर कोशिश करें।" if language == "Hindi" else text

    async def message(state, en, hi, kn):
        language = state["turn"]["language"]
        if language in {"English", "Hindi", "Kannada"}:
            return localized(language, en, hi, kn)
        return await localize_text(state, en)

    async def credential_error(state, exc):
        if exc.credential_message:
            reply = await localize_text(state, exc.credential_message)
            return respond(reply, "recoverable_failure", retry="")
        return None

    def select(candidate):
        return {"next": "route", "destination": candidate, "choices": [], "choice_id": "",
                "route": None, "last_reply": "", "retry": ""}

    async def offer(state, choices, refresh=True, discovery=False):
        names = []
        frequency = {}
        for choice in choices:
            for landmark in choice.get("nearby", []):
                frequency[landmark["id"]] = frequency.get(landmark["id"], 0) + 1
        language = state["turn"]["language"]
        async def display_name(name):
            translated = await spoken_place_name(name, language)
            return await localize_place_name(state, translated) if translated == name else translated
        for index, choice in enumerate(choices, 1):
            landmarks = sorted(choice.get("nearby", []), key=lambda item: frequency[item["id"]])
            near_names = [await display_name(item["name"]) for item in landmarks]
            near = ", ".join(near_names)
            label = await display_name(choice["name"])
            if near:
                label += await message(state, f" near {near}", f", {near} के पास", f", {near} ಹತ್ತಿರ")
            detail = choice.get("locality") or (choice.get("address") if choice.get("source") == "openstreetmap" else None)
            if detail:
                display_detail = await display_name(detail) if language == "Hindi" else detail
                label += f" ({display_detail})"
            display_index = await message(state, str(index), ("पहला", "दूसरा", "तीसरा", "चौथा", "पाँचवाँ")[index - 1] if 1 <= index <= 5 else str(index), str(index))
            names.append(f"{display_index}. {label}")
        count = len(choices)
        if discovery:
            prompt = await message(state, "Here are a few places near you. Anywhere you'd like to go? ",
                             "आसपास की कुछ जगहें हैं। इनमें से कहीं चलें? ",
                             "ನಿಮ್ಮ ಹತ್ತಿರದ ಕೆಲವು ಸ್ಥಳಗಳು. ಇವುಗಳಲ್ಲಿ ಎಲ್ಲಿಗಾದರೂ ಹೋಗೋಣವೇ? ")
        else:
            hindi_count = await localize_numbers(state, str(count))
            prompt = await message(state, f"I found {count} possible places. Which one did you mean? ",
                             f"{hindi_count} संभावित जगहें मिलीं। आपका मतलब कौन सी जगह है? ",
                             f"{count} ಸ್ಥಳಗಳು ಸಿಕ್ಕಿವೆ. ನೀವು ಯಾವ ಸ್ಥಳವನ್ನು ಉದ್ದೇಶಿಸಿದ್ದೀರಿ? ")
        return respond(prompt + " ".join(names), "awaiting_selection", choices=choices,
                       choice_id=str(uuid4()) if refresh else state["choice_id"], retry="")

    async def need_location(state, text):
        return respond(await message(state, "Share your location and I'll take it from there.",
                               "अपना स्थान बताइए, फिर मैं मदद करूँगा।",
                               "ನಿಮ್ಮ ಸ್ಥಳ ಹಂಚಿಕೊಳ್ಳಿ, ಮುಂದೆ ನಾನು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ."),
                       "missing_input", pending_text=text, needs_location=True)

    def new_search(query, locality="", *, exclude_ids=None, continuation=False):
        return {"next": "search", "query": query, "locality": locality,
                "route": None, "destination": None, "last_reply": "", "choices": [],
                "choice_id": "", "retry": "", "pending_text": "", "needs_location": False,
                "exclude_ids": exclude_ids or [], "shown_ids": (exclude_ids or []) if continuation else [],
                "continuation": continuation}

    async def start_discovery(state, start, text):
        if start is None:
            return await need_location(state, text)
        return {"next": "discover", "start": start, "pending_text": "",
                "needs_location": False, "retry": ""}

    def trip_context(state):
        route = state.get("route") or {}
        distance = float(state.get("navigation_distance", 0))
        landmarks = sorted(route.get("landmarks", []), key=lambda item: item["distanceAlongRoute"])
        remaining_landmarks = [item for item in landmarks if item["distanceAlongRoute"] > distance - 5]
        destination = state.get("destination") or {}
        return {
            "destination": {
                "name": destination.get("name"), "category": destination.get("category"),
                "locality": destination.get("locality"), "address": destination.get("address"),
                "nearby": destination.get("nearby", []),
            } if destination else None,
            "routeDistanceMeters": route.get("distanceMeters"),
            "distanceTravelledMeters": round(distance),
            "nextLandmark": ({
                "name": remaining_landmarks[0]["name"],
                "category": remaining_landmarks[0].get("category"),
                "distanceMeters": round(max(0, remaining_landmarks[0]["distanceAlongRoute"] - distance)),
            } if remaining_landmarks else None),
            "routeLandmarks": [{
                "name": item["name"], "category": item.get("category"),
                "distanceFromCurrentMeters": round(max(0, item["distanceAlongRoute"] - distance)),
            } for item in remaining_landmarks],
        }

    async def begin(state):
        turn = Turn.model_validate(state["turn"])
        start = turn.coordinates.model_dump() if turn.coordinates else state.get("start")
        choices = state.get("choices") or []
        text = turn.text.strip()
        auto_detect_text = turn.autoDetectLanguage and turn.event == "text"
        normalized = text.casefold().strip(" .!?")
        if turn.event == "travel_mode_change":
            if not turn.travelMode or not turn.coordinates or not state.get("destination") or not state.get("route"):
                return respond("Choose a destination and travel mode first.", "recoverable_failure")
            return {"next": "travel_mode_change"}
        if turn.event == "navigation_start":
            if not state.get("route"):
                return respond(await message(state, "Let's create a route first.", "पहले मार्ग बनाते हैं।",
                                       "ಮೊದಲು ಮಾರ್ಗವನ್ನು ರಚಿಸೋಣ."))
            return {"next": "navigation_start", "start": start}
        if turn.event == "navigation_update":
            if not state.get("navigation_active") or turn.coordinates is None:
                return respond("", "navigation_inactive")
            return {"next": "navigation_update", "start": start}
        if turn.event == "navigation_stop":
            return respond(await message(state, "Navigation stopped.", "नेविगेशन रोक दिया गया।",
                                   "ನ್ಯಾವಿಗೇಶನ್ ನಿಲ್ಲಿಸಲಾಗಿದೆ."),
                           navigation_active=False, off_route_count=0)
        if not auto_detect_text and choices and any(not re.fullmatch(r"(?:node|way|relation):[0-9]+", item["id"]) for item in choices):
            return respond(await message(state, "Let's look up that destination again.",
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
            return respond(await message(state, "Choose from the current options.", "मौजूदा विकल्प चुनें।",
                                   "ಈಗಿನ ಆಯ್ಕೆಗಳಿಂದ ಆರಿಸಿ."))
        text = text or (state.get("pending_text", "") if turn.event == "location" else "")
        normalized = text.casefold().strip(" .!?")
        destination_request = re.fullmatch(
            r"\s*(?:please\s+)?(?:"
            r"take me to|navigate(?: me)? to|directions to|go to|"
            r"i want to go to|i wanna go to|i would like to go to|i'd like to go to|"
            r"i want to visit|i'd like to visit"
            r")\s+(?:(?:a|an|the)\s+)?(.+?)\s*[.!?]*",
            text, re.IGNORECASE,
        )
        # Common romanized-Hindi speech commands should not depend on an LLM
        # correctly extracting the place name from the locked UI language.
        roman_hindi_destination = re.fullmatch(
            r"\s*(?:mujhe|mujhko)\s+(.+?)\s+"
            r"(?:jaana|jana|jaanaa|jaan)\s+(?:hai|h(?:ai)?)\s*[.!?]*",
            text, re.IGNORECASE,
        )
        destination_match = destination_request or roman_hindi_destination
        if not auto_detect_text and (destination_match or normalized in {"museum", "meuseum", "temple", "hospital"}):
            query = destination_match[1].strip(" .!?") if destination_match else text
            if start is None:
                return await need_location(state, text) | {"choices": [], "choice_id": "", "retry": ""}
            area = re.fullmatch(r"(.+?)\s+in\s+(.+)", query, re.IGNORECASE)
            return new_search(area[1], area[2]) | {"start": start} if area else new_search(query) | {"start": start}
        if not auto_detect_text and normalized in {
            "what are the nearby places i can go to", "which places can i go to",
            "what's nearby", "what is nearby", "what places are nearby",
        }:
            return await start_discovery(state, start, text)
        # Numeric option labels carry no conversational language signal, so they
        # can use the fast path without suppressing language detection for spoken replies.
        simple_choice_reply = bool(
            re.fullmatch(r"(?:option |the )?[0-9]+(?:st|nd|rd|th)?(?: one)?", normalized)
        )
        if choices and (not auto_detect_text or simple_choice_reply):
            ordinal = re.fullmatch(r"(?:option |the )?(\d+)(?:st|nd|rd|th)?(?: one)?", normalized)
            words = {"first": 1, "second": 2, "third": 3, "पहला": 1, "दूसरा": 2, "ಮೊದಲನೆಯದು": 1, "ಎರಡನೆಯದು": 2}
            number = int(ordinal[1]) if ordinal else words.get(normalized.removeprefix("the ").removesuffix(" one"))
            yes = turn.accepted is True or normalized in {"yes", "हाँ", "ಹೌದು"}
            no = turn.accepted is False or normalized in {"no", "नहीं", "ಇಲ್ಲ"}
            if no:
                return respond(await message(state, "Tell me the place name or area.", "जगह या इलाका बताइए।",
                                       "ಸ್ಥಳದ ಹೆಸರು ಅಥವಾ ಪ್ರದೇಶ ತಿಳಿಸಿ."), choices=[], choice_id="")
            if 0 < (number or 0) <= len(choices):
                return select(choices[number - 1]) | {"start": start}
            if yes and len(choices) == 1:
                return select(choices[0]) | {"start": start}
            if turn.event == "choice":
                candidate = next((item for item in choices if item["id"] == turn.candidateId), None)
                return (select(candidate) | {"start": start}) if candidate else await offer(state, choices, refresh=False)
            if yes or number is not None:
                return await offer(state, choices, refresh=False)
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
                return await offer(state, choices, refresh=False)
        if not text:
            return respond(await message(state, "What would you like to do?", "आप क्या करना चाहेंगे?",
                                   "ನೀವು ಏನು ಮಾಡಲು ಬಯಸುತ್ತೀರಿ?"),
                           "missing_input", start=start, pending_text="", needs_location=False)
        if not auto_detect_text and state.get("route") and re.search(r"\bhow far\b.*\b(?:this|next) landmark\b", normalized):
            landmark = trip_context(state)["nextLandmark"]
            if landmark:
                metres = landmark["distanceMeters"]
                spoken_distance = await localize_numbers(state, str(metres))
                spoken_name = await spoken_place_name(landmark["name"], state["turn"]["language"])
                if spoken_name == landmark["name"]:
                    spoken_name = await localize_place_name(state, spoken_name)
                return respond(await message(
                    state, f"{landmark['name']} is about {metres} metres from here.",
                    f"{spoken_name} यहाँ से लगभग {spoken_distance} मीटर दूर है।",
                    f"{landmark['name']} ಇಲ್ಲಿಂದ ಸುಮಾರು {metres} ಮೀಟರ್ ದೂರದಲ್ಲಿದೆ.",
                ), start=start)
        if not auto_detect_text and start is None and normalized in {"bus stop", "museum", "meuseum", "temple", "hospital"}:
            return await need_location(state, text)
        return {"next": "interpret", "start": start, "pending_text": text, "needs_location": False}

    async def interpret(state):
        choices = state.get("choices") or []
        labels = [{
            "id": choice["id"], "name": choice["name"],
            "area": choice.get("locality") or choice.get("address"),
            "landmarks": [item["name"] for item in choice.get("nearby", [])],
        } for choice in choices]
        inference_started = perf_counter()
        try:
            intent = await model.interpret(
                state["pending_text"], labels, state.get("query"), state["turn"]["language"],
                auto_detect_language=bool(state["turn"].get("autoDetectLanguage")),
                context={"recent": state.get("history", []),
                         "destination": (state.get("destination") or {}).get("name"),
                         "directions": state.get("last_reply") or None,
                         "routeReady": bool(state.get("route")),
                         "navigationActive": bool(state.get("navigation_active")),
                         "trip": trip_context(state)},
            )
        except CredentialError as exc:
            return respond(await localize_text(state, str(exc)), "recoverable_failure", retry="")
        finally:
            logger.info("[perf] component=agent stage=intent_inference trace=%s duration_ms=%.3f", trace_id.get(), (perf_counter() - inference_started) * 1000)
        if intent is None:
            return respond(await message(state, "I couldn't interpret that. Please check the agent logs and API credentials, then try again.", "मैं आपकी बात समझ नहीं पाया। कृपया फिर कोशिश करें।",
                                   "ಮತ್ತೊಮ್ಮೆ ಪ್ರಯತ್ನಿಸಿ."), "recoverable_failure", retry="interpret")
        if state["turn"].get("autoDetectLanguage"):
            resolved_turn = {**state["turn"], "language": intent.responseLanguage, "autoDetectLanguage": False}
            state = {**state, "turn": resolved_turn}
        else:
            # The signed-in user's UI language is the response-language contract.
            # Do not let an LLM infer or override it from the latest spoken sentence.
            intent = intent.model_copy(update={"responseLanguage": state["turn"]["language"]})
        logger.info("[agent] intent trace=%s action=%s language=%s", trace_id.get(), intent.action, state["turn"]["language"])
        cleared = {"pending_text": "", "turn": state["turn"]}
        if intent.action == "start_navigation" and state.get("route"):
            return {"next": "navigation_start", **cleared}
        if intent.action == "select":
            candidate = next((choice for choice in choices if choice["id"] == intent.candidateId), None)
            if candidate:
                return select(candidate) | cleared
        if intent.action == "cancel":
            return respond(await message(state, "Trip cancelled.", "यात्रा रद्द हुई।", "ಪ್ರಯಾಣ ರದ್ದಾಗಿದೆ."),
                           **cleared, choices=[], choice_id="", route=None, destination=None,
                           last_reply="", retry="", query="", locality="")
        if intent.action in {"repeat", "distance"}:
            if not state.get("route"):
                return respond(await message(state, "Let's pick a place first. Where shall we go?",
                                       "पहले एक जगह चुनते हैं। कहाँ चलें?",
                                       "ಮೊದಲು ಒಂದು ಸ್ಥಳ ಆಯ್ಕೆ ಮಾಡೋಣ. ಎಲ್ಲಿಗೆ ಹೋಗೋಣ?"), **cleared)
            distance = round(state["route"]["distanceMeters"])
            hindi_distance = await localize_numbers(state, str(distance))
            reply = state["last_reply"] if intent.action == "repeat" else await message(
                state, f"The original route was {distance} metres.", f"मूल मार्ग {hindi_distance} मीटर था।",
                f"ಮೂಲ ಮಾರ್ಗ {distance} ಮೀಟರ್ ಇತ್ತು.")
            if intent.action == "repeat" and state["turn"]["language"] == "Hindi":
                reply = await localize_text(state, reply)
            return respond(reply, **cleared)
        if intent.action == "navigate" and intent.destination.strip():
            if state.get("start") is None:
                return await need_location(state, state["pending_text"]) | {"choices": [], "choice_id": "", "turn": state["turn"]}
            return new_search(intent.destination.strip(), intent.locality.strip()) | {"turn": state["turn"]}
        if intent.action == "discover" and intent.destination.strip():
            if state.get("start") is None:
                return await need_location(state, state["pending_text"]) | {"choices": [], "choice_id": "", "turn": state["turn"]}
            shown = list(dict.fromkeys([
                *state.get("shown_ids", []), *(choice["id"] for choice in choices),
            ]))
            return new_search(
                intent.destination.strip(), intent.locality.strip(),
                exclude_ids=shown, continuation=True,
            ) | {"turn": state["turn"]}
        if intent.action == "discover":
            return await start_discovery(state, state.get("start"), state["pending_text"]) | {"turn": state["turn"]}
        if intent.action == "help":
            return respond(await message(state,
                "I can find places nearby, guide you using local landmarks, or keep you company along the way. Where would you like to go?",
                "मैं पास की जगहें ढूँढ सकता हूँ, पहचान की जगहों से रास्ता बता सकता हूँ और सफ़र में बात कर सकता हूँ। कहाँ चलें?",
                "ಹತ್ತಿರದ ಸ್ಥಳಗಳನ್ನು ಹುಡುಕಬಹುದು, ಗುರುತುಗಳ ಮೂಲಕ ದಾರಿ ಹೇಳಬಹುದು, ಪ್ರಯಾಣದಲ್ಲಿ ಮಾತಾಡಬಹುದು. ಎಲ್ಲಿಗೆ ಹೋಗೋಣ?"), **cleared)
        if intent.reply and intent.action in {"chat", "clarify"}:
            reply = intent.reply
            language = state["turn"]["language"]
            language_mismatch = not response_matches_language(state, reply)
            if language_mismatch:
                reply = await localize_text(state, reply)
                if not response_matches_language(state, reply):
                    reply = await message(
                        state,
                        "I'm here to help with your journey. What would you like to know?",
                        "मैं आपकी यात्रा में मदद के लिए यहाँ हूँ। आप क्या जानना चाहेंगे?",
                        "ನಿಮ್ಮ ಪ್ರಯಾಣಕ್ಕೆ ಸಹಾಯ ಮಾಡಲು ನಾನು ಇಲ್ಲಿದ್ದೇನೆ. ನಿಮಗೆ ಏನು ತಿಳಿಯಬೇಕು?",
                    )
            return respond(
                reply,
                "navigation_active" if state.get("navigation_active") else "reply",
                **cleared,
                navigation_active=bool(state.get("navigation_active")),
            )
        if intent.action == "select" and choices:
            return await offer(state, choices, refresh=False) | cleared
        return respond(await message(state, "What would you like to explore?", "आप कहाँ घूमना चाहेंगे?",
                               "ನೀವು ಯಾವ ಸ್ಥಳ ನೋಡಲು ಬಯಸುತ್ತೀರಿ?"), **cleared)

    async def discover(state):
        try:
            places = await tools.discover_places(state["start"])
        except ToolError as exc:
            if error_reply := await credential_error(state, exc):
                return error_reply
            return respond(await message(state, "I couldn't look up places nearby. Try again.",
                                   "पास की जगहें नहीं ढूँढ पाया। फिर कोशिश करें।",
                                   "ಹತ್ತಿರದ ಸ್ಥಳಗಳನ್ನು ಹುಡುಕಲು ಆಗಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."),
                           "recoverable_failure", retry="discover")
        if not places:
            return respond(await message(state, "I don't have any places listed near here. Is there somewhere you'd like to try?",
                                   "यहाँ पास की कोई जगह मेरी सूची में नहीं है। कहीं और चलें?",
                                   "ಹತ್ತಿರದ ಸ್ಥಳಗಳು ನನ್ನ ಪಟ್ಟಿಯಲ್ಲಿಲ್ಲ. ಬೇರೆ ಎಲ್ಲಿಗಾದರೂ ಹೋಗೋಣವೇ?"),
                           choices=[], choice_id="", retry="")
        return await offer(state, [place.model_dump() for place in places], discovery=True)

    async def search(state):
        try:
            places = await tools.search_destination(
                state["query"], state["locality"], state.get("start"), state.get("exclude_ids"),
            )
        except ToolError as exc:
            if error_reply := await credential_error(state, exc):
                return error_reply
            return respond(await message(state, "Place search is unavailable. Please check the backend logs and verify your API credentials, then try again.", "खोज उपलब्ध नहीं है।",
                                   "ಸ್ಥಳ ಹುಡುಕಾಟ ಲಭ್ಯವಿಲ್ಲ."), "recoverable_failure", retry="search")
        logger.info("[agent] search_results trace=%s count=%s", trace_id.get(), len(places))
        if not places:
            if state.get("continuation"):
                return respond(await message(state, "Those are all the ones I found nearby.",
                                       "आसपास मुझे बस यही मिले।",
                                       "ಹತ್ತಿರದಲ್ಲಿ ನನಗೆ ಸಿಕ್ಕಿದ್ದು ಇಷ್ಟೇ."), retry="")
            return respond(await message(state, "I couldn't find that place. Try another name or area.",
                                   "वह जगह नहीं मिली। दूसरा नाम या इलाका बताइए।",
                                   "ಆ ಸ್ಥಳ ಸಿಗಲಿಲ್ಲ. ಇನ್ನೊಂದು ಹೆಸರು ಅಥವಾ ಪ್ರದೇಶ ತಿಳಿಸಿ."), retry="")
        if not state.get("continuation") and all(
            place.matchType == "category" for place in places
        ):
            category = state["query"]
            return respond(await message(
                state,
                f"Which {category} do you want to go to? If you don't know the name, I can show you nearby options.",
                f"आप किस {category} जाना चाहते हैं? नाम नहीं पता हो तो मैं आसपास के विकल्प दिखा सकता हूँ।",
                f"ನೀವು ಯಾವ {category}ಗೆ ಹೋಗಬೇಕು? ಹೆಸರು ಗೊತ್ತಿಲ್ಲದಿದ್ದರೆ ಹತ್ತಿರದ ಆಯ್ಕೆಗಳನ್ನು ತೋರಿಸಬಹುದು.",
            ), choices=[], choice_id="", retry="")
        if len(places) == 1 and places[0].matchType not in {"category", "semantic_candidate"}:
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
        except ToolError as exc:
            if error_reply := await credential_error(state, exc):
                return error_reply
            return respond(await message(state, "Landmarks are unavailable. Try again.", "पहचान स्थल उपलब्ध नहीं हैं।",
                                   "ಗುರುತು ಸ್ಥಳಗಳು ಲಭ್ಯವಿಲ್ಲ."), "recoverable_failure", retry="nearby")
        return await offer(state, [p | {"nearby": [item.model_dump() for item in landmarks.get(p["id"], [])]}
                             for p in choices])

    async def travel_mode_change(state):
        # Keep the current route and navigation checkpoint state intact until
        # routing AND landmark enrichment for the replacement have succeeded.
        turn = Turn.model_validate(state["turn"])
        destination = state["destination"]
        origin = turn.coordinates.model_dump()
        active = bool(state.get("navigation_active"))
        try:
            result = await tools.calculate_route(origin, Place.model_validate(destination), turn.travelMode)
            if result.model_dump().get("travelMode") != turn.travelMode:
                raise ToolError("/api/routes")
            enriched = await tools.get_route_landmarks(result, turn.personalPreferences)
            result.landmarks = [
                landmark for landmark in enriched.landmarks
                if landmark.id != destination["id"]
                and landmark.name.casefold().strip() != destination["name"].casefold().strip()
            ]
        except ToolError:
            return respond(await message(state, "Could not change travel mode. Your previous route is unchanged.",
                "यात्रा का तरीका नहीं बदल सका। पुराना रास्ता वही है।",
                "ಪ್ರಯಾಣದ ವಿಧಾನ ಬದಲಾಯಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಹಿಂದಿನ ಮಾರ್ಗ ಬದಲಾಗಿಲ್ಲ."), "recoverable_failure")
        reply = await message(state, "Route updated for your selected travel mode.",
            "आपके चुने हुए यात्रा के तरीके के लिए रास्ता बदल दिया गया है।",
            "ನೀವು ಆಯ್ಕೆ ಮಾಡಿದ ಪ್ರಯಾಣದ ವಿಧಾನಕ್ಕೆ ಮಾರ್ಗವನ್ನು ನವೀಕರಿಸಲಾಗಿದೆ.")
        return respond(reply, "navigation_active" if active else "route_ready",
            route=result.model_dump() | {"landmarkStatus": enriched.landmarkStatus},
            start=origin, navigation_active=active, navigation_distance=0,
            passed_checkpoint_ids=[], announced_navigation_ids=[], off_route_count=0,
            landmark_deadline=None, credential_warning="", retry="", last_reply=reply)

    async def route(state):
        destination = state["destination"]

        async def calculate():
            return await tools.calculate_route(state["start"], Place.model_validate(destination))

        if not destination.get("nearby"):
            # OSRM only needs the destination coordinates; nearby references
            # enrich the response but are not inputs to route calculation.
            nearby, result = await asyncio.gather(
                tools.get_nearby_landmarks([destination["id"]]), calculate(),
                return_exceptions=True,
            )
            if isinstance(nearby, ToolError):
                if error_reply := await credential_error(state, nearby):
                    return error_reply
            elif isinstance(nearby, BaseException):
                raise nearby
            else:
                destination = destination | {
                    "nearby": [item.model_dump() for item in nearby.get(destination["id"], [])]
                }
        else:
            try:
                result = await calculate()
            except ToolError as exc:
                result = exc

        if isinstance(result, ToolError):
            if error_reply := await credential_error(state, result):
                return error_reply
            return respond(await message(state, "I couldn't calculate the route. Try again.", "मार्ग नहीं मिला।",
                                   "ಮಾರ್ಗ ಲೆಕ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ."), "recoverable_failure", retry="route")
        if isinstance(result, BaseException):
            raise result
        return {"next": "enrich", "route": result.model_dump(), "destination": destination}

    async def enrich(state):
        result = Route.model_validate(state["route"])
        try:
            enriched = await tools.get_route_landmarks(result, state.get("turn", {}).get("personalPreferences"))
            result.landmarks = enriched.landmarks
        except ToolError as exc:
            if error_reply := await credential_error(state, exc):
                return error_reply
            return {"next": "narrate", "retry": "enrich"}
        destination = state["destination"]
        result.landmarks = [
            landmark for landmark in result.landmarks
            if landmark.id != destination["id"]
            and landmark.name.casefold().strip() != destination["name"].casefold().strip()
        ]
        return {"next": "narrate", "route": result.model_dump() | {"landmarkStatus": enriched.landmarkStatus}, "retry": "enrich" if enriched.landmarkStatus == "unavailable" else ""}

    async def narrate(state):
        reply = await message(
            state,
            "Okay. I've drawn the route and selected the landmarks we'll encounter along the way. We can start navigation whenever you're ready.",
            "ठीक है। मैंने रास्ता बना दिया है और रास्ते में आने वाले पहचान-स्थल चुन लिए हैं। जब आप तैयार हों, हम नेविगेशन शुरू कर सकते हैं।",
            "ಸರಿ. ನಾನು ಮಾರ್ಗವನ್ನು ಸಿದ್ಧಪಡಿಸಿ, ದಾರಿಯಲ್ಲಿ ಸಿಗುವ ಗುರುತು ಸ್ಥಳಗಳನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದೇನೆ. ನೀವು ಸಿದ್ಧರಾದಾಗ ನ್ಯಾವಿಗೇಶನ್ ಆರಂಭಿಸಬಹುದು.",
        )
        return respond(reply, "route_ready", last_reply=reply,
                       navigation_active=False, navigation_distance=0,
                       passed_checkpoint_ids=[], announced_navigation_ids=[],
                       off_route_count=0)

    async def spoken_place_name(name, language):
        if language != "Hindi" or not name:
            return name
        translator = getattr(model, "localize_place_name", None)
        if translator:
            try:
                value = await translator(name, language)
                if value and re.search(r"[\u0900-\u097F]", value) and not re.search(r"[A-Za-z]", value):
                    return value
            except CredentialError:
                logger.warning("[agent] place_name_localization_unavailable")
        known = {
            "siddapura": "सिद्धापुरा",
            "siddhapura": "सिद्धापुरा",
            "siddapura bus stop": "सिद्धापुरा बस स्टॉप",
            "siddhapura bus stop": "सिद्धापुरा बस स्टॉप",
            "hope farm": "होप फार्म",
            "itpl": "आईटीपीएल",
            "brookefield": "ब्रुकफील्ड",
            "varthur": "वरथुर",
            "varthur main road": "वरथुर मेन रोड",
            "marathahalli": "मराठहल्ली",
            "marathalli": "मराठहल्ली",
            "cubbon park": "कब्बन पार्क",
            "whitefield": "व्हाइटफ़ील्ड",
            "lake mist apartments": "लेक मिस्ट अपार्टमेंट्स",
            "city medical store": "सिटी मेडिकल स्टोर",
            "ambur dum biryani": "अंबूर दम बिरयानी",
        }
        return known.get(" ".join(name.casefold().split()), name)

    async def localize_numbers(state, value):
        if state["turn"]["language"] != "Hindi":
            return value
        translator = getattr(model, "localize", None)
        if not translator:
            return value
        try:
            translated = await translator(value, "Hindi")
            if translated and re.search(r"[\u0900-\u097F]", translated) and not re.search(r"[A-Za-z0-9]", translated):
                return translated
        except CredentialError:
            logger.warning("[agent] number_localization_unavailable")
        return value

    async def localize_place_name(state, name):
        if state["turn"]["language"] != "Hindi" or not name:
            return name
        translator = getattr(model, "localize_place_name", None)
        if translator:
            try:
                value = await translator(name, "Hindi")
                if value and re.search(r"[\u0900-\u097F]", value) and not re.search(r"[A-Za-z0-9]", value):
                    return value
            except CredentialError:
                logger.warning("[agent] place_name_localization_unavailable")
        return name

    async def natural_navigation_reply(state, facts, fallback):
        generator = getattr(model, "navigation_cue", None)
        if generator:
            reply = await generator(facts, state["turn"]["language"])
            # Keep the live voice natural even if a smaller/local model ignores
            # the style instruction and falls back to GPS-like stock wording.
            robotic_phrases = (
                "just ahead", "continue on route", "continue on the route", "alright", "all right",
            )
            repeated_watch_phrase = bool(
                reply
                and "keep an eye out" in reply.casefold()
                and "keep an eye out" in str(facts.get("previousSpokenUpdate") or "").casefold()
            )
            language = state["turn"]["language"]
            correct_language = bool(reply) and response_matches_language(state, reply)
            if (
                reply
                and correct_language
                and not repeated_watch_phrase
                and not any(phrase in reply.casefold() for phrase in robotic_phrases)
            ):
                return reply
        return fallback

    async def maneuver_text(state, step, prefix=False):
        modifier = (step or {}).get("modifier")
        kind = (step or {}).get("type")
        if kind in {"roundabout", "rotary", "roundabout turn"}:
            return await message(state, "enter the roundabout", "गोल चक्कर में प्रवेश करें", "ವೃತ್ತವನ್ನು ಪ್ರವೇಶಿಸಿ")
        turns = {
            "left": ("turn left", "बाएँ मुड़ें", "ಎಡಕ್ಕೆ ತಿರುಗಿ"),
            "right": ("turn right", "दाएँ मुड़ें", "ಬಲಕ್ಕೆ ತಿರುಗಿ"),
            "slight left": ("bear left", "हल्का बाएँ मुड़ें", "ಸ್ವಲ್ಪ ಎಡಕ್ಕೆ ತಿರುಗಿ"),
            "slight right": ("bear right", "हल्का दाएँ मुड़ें", "ಸ್ವಲ್ಪ ಬಲಕ್ಕೆ ತಿರುಗಿ"),
            "sharp left": ("turn sharply left", "तेज़ बाएँ मुड़ें", "ತೀವ್ರವಾಗಿ ಎಡಕ್ಕೆ ತಿರುಗಿ"),
            "sharp right": ("turn sharply right", "तेज़ दाएँ मुड़ें", "ತೀವ್ರವಾಗಿ ಬಲಕ್ಕೆ ತಿರುಗಿ"),
            "uturn": ("make a U-turn", "यू-टर्न लें", "ಯು-ಟರ್ನ್ ತೆಗೆದುಕೊಳ್ಳಿ"),
        }
        value = turns.get(modifier, ("continue on this route", "इसी रास्ते पर आगे बढ़ें", "ಈ ಮಾರ್ಗದಲ್ಲೇ ಮುಂದುವರಿಯಿರಿ"))
        text = await message(state, *value)
        if not prefix:
            return text
        road = await spoken_place_name((step or {}).get("name"), state["turn"]["language"])
        if road == (step or {}).get("name"):
            road = await localize_place_name(state, road)
        road_suffix = await message(
            state,
            f" onto {road}" if road else "",
            f" और {road} पर जाएँ" if road else "",
            f" ಮತ್ತು {road} ರಸ್ತೆಗೆ ಹೋಗಿ" if road else "",
        )
        return await message(
            state,
            f"There's a turn coming up—{text}{road_suffix}, then stay with that road.",
            f"अब एक मोड़ आने वाला है—{text}{road_suffix}, फिर उसी रास्ते पर चलते रहें।",
            f"ಮುಂದೆ ಒಂದು ತಿರುವು ಬರುತ್ತದೆ—{text}{road_suffix}, ನಂತರ ಅದೇ ರಸ್ತೆಯಲ್ಲಿ ಮುಂದುವರಿಯಿರಿ.",
        )

    async def landmark_guidance(state, landmark, steps):
        name = await spoken_place_name(landmark["name"], state["turn"]["language"])
        if name == landmark["name"]:
            name = await localize_place_name(state, name)
        return await message(
            state, f"{name} is our next marker. Stay with this road for now—I'll guide you through the turns as they come.",
            f"ठीक है, अगला पहचान-स्थल {name} है। अभी इसी रास्ते पर चलते रहें—आने वाले मोड़ों पर मैं आपको बताता रहूँगा।",
            f"ಸರಿ, ನಮ್ಮ ಮುಂದಿನ ಗುರುತು {name}. ಸದ್ಯಕ್ಕೆ ಇದೇ ರಸ್ತೆಯಲ್ಲಿ ಸಾಗಿರಿ—ತಿರುವುಗಳು ಬಂದಂತೆ ನಾನು ದಾರಿ ಹೇಳುತ್ತೇನೆ.",
        )

    async def navigation_start(state):
        destination = await spoken_place_name(state["destination"]["name"], state["turn"]["language"])
        if destination == state["destination"]["name"]:
            destination = await localize_place_name(state, destination)
        reply = await message(
            state, f"Let's go to {destination}.",
            f"चलिए {destination} चलते हैं।", f"{destination}ಗೆ ಹೋಗೋಣ.",
        )
        return respond(reply, "navigation_active", navigation_active=True,
                       navigation_distance=0, passed_checkpoint_ids=[],
                       announced_navigation_ids=["navigation_started"],
                       off_route_count=0, last_reply=reply)

    async def navigation_update(state):
        turn = Turn.model_validate(state["turn"])
        try:
            progress = await tools.navigation_progress(
                state["route"], turn.coordinates.model_dump(), accuracy=turn.accuracy,
                speed=turn.speed, update_interval_seconds=turn.updateIntervalSeconds,
                previous_distance=state.get("navigation_distance", 0),
                passed_ids=state.get("passed_checkpoint_ids", []),
                announced_ids=state.get("announced_navigation_ids", []),
            )
        except ToolError as exc:
            warning = await localize_text(
                state,
                exc.credential_message or "Navigation updates are unavailable. Please check the logs and API credentials.",
            )
            return respond(warning if state.get("credential_warning") != warning else "",
                           "navigation_active", retry="navigation_update", credential_warning=warning)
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
        facts["previousSpokenUpdate"] = state.get("last_reply") or None
        next_name = (progress.nextLandmark or {}).get("name")
        spoken_next_name = await spoken_place_name(next_name, state["turn"]["language"]) if next_name else None
        if spoken_next_name == next_name and next_name and state["turn"]["language"] == "Hindi":
            spoken_next_name = await localize_place_name(state, next_name)
        instruction = (progress.nextManeuver or {}).get("instruction")
        speech_segments = []
        if progress.arrived:
            destination_name = await spoken_place_name(state["destination"]["name"], state["turn"]["language"])
            if destination_name == state["destination"]["name"]:
                destination_name = await localize_place_name(state, destination_name)
            fallback = await message(state, f"You have reached {destination_name}. Navigation is complete.",
                               f"आप {destination_name} पहुँच गए हैं। नेविगेशन पूरा हुआ।",
                               f"ನೀವು {state['destination']['name']} ತಲುಪಿದ್ದೀರಿ. ನ್ಯಾವಿಗೇಶನ್ ಪೂರ್ಣಗೊಂಡಿದೆ.")
        elif progress.offRoute:
            fallback = await message(state, "You seem to be off the route. Please return toward the marked route.",
                               "आप मार्ग से बाहर लग रहे हैं। चिह्नित मार्ग की ओर लौटें।",
                               "ನೀವು ಮಾರ್ಗದಿಂದ ಹೊರಗಿರುವಂತೆ ಕಾಣುತ್ತಿದೆ. ಗುರುತಿಸಿದ ಮಾರ್ಗಕ್ಕೆ ಮರಳಿ.")
        elif progress.event == "maneuver_approaching":
            fallback = await maneuver_text(state, progress.nextManeuver or {}, prefix=True)
        elif progress.event == "checkpoint_next" and progress.nextLandmark:
            fallback = await landmark_guidance(state, progress.nextLandmark, progress.directionsToNextLandmark)
        elif progress.event == "checkpoint_approaching" and next_name:
            nearby_turn = progress.checkpointManeuver
            if nearby_turn:
                turn_text = await maneuver_text(state, nearby_turn)
                fallback = await message(
                    state, f"You should be coming up on {next_name} now. {turn_text.capitalize()} there, then stay with that road.",
                    f"अब {spoken_next_name} पास आना चाहिए। वहाँ {turn_text}, फिर उसी रास्ते पर चलते रहें।",
                    f"ಈಗ {next_name} ಹತ್ತಿರ ಬರುತ್ತಿರಬೇಕು. ಅಲ್ಲಿ {turn_text}, ನಂತರ ಅದೇ ರಸ್ತೆಯಲ್ಲಿ ಮುಂದುವರಿಯಿರಿ.",
                )
            else:
                variation = sum(ord(character) for character in next_name) % 4
                options = [
                    await message(state, f"We're getting close to {next_name} now.",
                            f"अब हम {spoken_next_name} के करीब पहुँच रहे हैं।",
                            f"ಈಗ ನಾವು {next_name} ಹತ್ತಿರ ಬರುತ್ತಿದ್ದೇವೆ."),
                    await message(state, f"{next_name} should be coming up along this stretch.",
                            f"इसी रास्ते पर अब {spoken_next_name} आने वाला है।",
                            f"ಈ ದಾರಿಯಲ್ಲಿ ಈಗ {next_name} ಸಿಗಬೇಕು."),
                    await message(state, f"We're nearly at {next_name}—keep an eye out for it now.",
                            f"हम लगभग {spoken_next_name} पहुँच गए हैं—अब उस पर नज़र रखें।",
                            f"ನಾವು ಬಹುತೇಕ {next_name} ತಲುಪಿದ್ದೇವೆ—ಈಗ ಅದನ್ನು ಗಮನಿಸಿ."),
                    await message(state, f"{next_name} is coming up now; we're almost there.",
                            f"अब {spoken_next_name} आने वाला है; हम लगभग वहाँ पहुँच गए हैं।",
                            f"ಈಗ {next_name} ಬರುತ್ತಿದೆ; ನಾವು ಬಹುತೇಕ ಅಲ್ಲಿಗೆ ತಲುಪಿದ್ದೇವೆ."),
                ]
                fallback = options[variation]
        else:
            fallback = (
                await maneuver_text(state, progress.nextManeuver or {})
                if progress.nextManeuver
                else await message(state, "Stay with this road for now.", "अभी इसी रास्ते पर चलते रहें।", "ಸದ್ಯಕ್ಕೆ ಇದೇ ರಸ್ತೆಯಲ್ಲಿ ಮುಂದುವರಿಯಿರಿ.")
            )
        landmark_cue = progress.event in {"checkpoint_next", "checkpoint_approaching"}
        warning = state.get("credential_warning", "")
        try:
            reply = fallback if landmark_cue or progress.arrived else await natural_navigation_reply(state, facts, fallback)
        except CredentialError as exc:
            reply = fallback
            if warning != str(exc):
                reply = await localize_text(state, f"{fallback} {exc} Basic navigation guidance will continue.")
            warning = str(exc)
        updates["credential_warning"] = warning
        speech_segments = [reply]
        announced = list(dict.fromkeys([
            *announced_base, progress.eventId, *progress.additionalEventIds,
        ]))
        return respond(reply, "arrived" if progress.arrived else "navigation_active",
                       speech_segments=speech_segments,
                       navigation_event=progress.event, **updates,
                       landmark_deadline=progress.nextLandmark["distanceAlongRoute"] if landmark_cue else None,
                       navigation_active=not progress.arrived,
                       announced_navigation_ids=announced, last_reply=reply)

    def transition(node_name):
        def next_node(state):
            logger.info("[agent] transition trace=%s node=%s next=%s", trace_id.get(), node_name, state["next"])
            return state["next"]
        return next_node

    def log_node(name, node):
        async def run(state):
            started = perf_counter()
            try:
                updates = await node(state)
            finally:
                logger.info("[perf] component=agent stage=node.%s trace=%s duration_ms=%.3f", name, trace_id.get(), (perf_counter() - started) * 1000)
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
                       "navigation_start": navigation_start, "navigation_update": navigation_update,
                       "travel_mode_change": travel_mode_change}.items():
        graph.add_node(name, log_node(name, node))
        graph.add_conditional_edges(name, transition(name))
    graph.add_edge(START, "begin")
    return graph.compile(checkpointer=saver)
