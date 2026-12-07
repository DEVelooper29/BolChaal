import httpx
import pytest

from bolchaal_agent.language import LanguageModel, Settings
from bolchaal_agent.tools import NavigationTools, ToolError


@pytest.mark.asyncio
@pytest.mark.parametrize("primary_succeeds", [True, False])
async def test_provider_accepts_null_slots_and_falls_back(primary_succeeds):
    hosts = []

    def reply(request):
        hosts.append(request.url.host)
        data = '{"action":"navigate","responseLanguage":"English","destination":"Market","locality":null,"candidateId":null}'
        if request.url.host == "api.groq.com":
            if primary_succeeds:
                return httpx.Response(200, json={"choices": [{"message": {"content": data}}]})
            return httpx.Response(503)
        return httpx.Response(200, json={"message": {"content": "<think>reasoning</think>" + data}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as http:
        model = LanguageModel(http, Settings(groq_api_key="test", ollama_base_url="http://ollama.test"))
        intent = await model.interpret("Market", [], None, "English")
    assert intent.destination == "Market" and intent.locality == ""
    assert hosts == (["api.groq.com"] if primary_succeeds else ["api.groq.com", "ollama.test"])


@pytest.mark.asyncio
@pytest.mark.parametrize(("text", "expected"), [
    ("Let's head to the mall. Start here and [[1]], then [[2]].", "Let's head to the mall. Start here and turn left, then you'll reach the mall."),
    ("First [[2]], then [[1]].", None),
    ("Start with [[1]].", None),
    ("[[1]], [[1]], [[2]].", None),
])
async def test_narration_preserves_route_cues(text, expected):
    class Narrator(LanguageModel):
        async def generate(self, schema, prompt, data):
            return schema(text=text)

    async with httpx.AsyncClient() as http:
        reply = await Narrator(http, Settings()).narrate(
            "the mall", ["turn left", "you'll reach the mall"], "English",
        )
    assert reply == expected


@pytest.mark.asyncio
async def test_backend_credential_error_is_preserved():
    def reply(request):
        return httpx.Response(503, json={'error': 'API credentials for SUPABASE_SECRET_KEY are missing. Please fix this key and try again.'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as http:
        tools = NavigationTools(http)
        with pytest.raises(ToolError) as error:
            await tools.search_destination('mall', '')
    assert 'SUPABASE_SECRET_KEY' in error.value.credential_message


def test_language_registry_accepts_planned_languages_without_enabling_them():
    from uuid import uuid4

    from bolchaal_agent.directions import localized
    from bolchaal_agent.models import Turn

    turn = Turn(sessionId=uuid4(), turnId=uuid4(), language="Marathi")
    assert turn.language == "Marathi"
    assert localized("Marathi", "Hello", "नमस्ते", "ನಮಸ್ಕಾರ") == "Hello"


def test_language_registry_accepts_gujarati():
    from uuid import uuid4

    from bolchaal_agent.directions import localized
    from bolchaal_agent.models import Turn

    turn = Turn(sessionId=uuid4(), turnId=uuid4(), language="Gujarati")
    assert turn.language == "Gujarati"
    assert localized("Gujarati", "Turn left", "बाएँ मुड़ें", "ಎಡಕ್ಕೆ ತಿರುಗಿ", "ડાબે વળો") == "ડાબે વળો"


def test_language_registry_rejects_unknown_language():
    from uuid import uuid4

    from pydantic import ValidationError

    from bolchaal_agent.models import Turn

    with pytest.raises(ValidationError):
        Turn(sessionId=uuid4(), turnId=uuid4(), language="Klingon")


@pytest.mark.asyncio
async def test_intent_parser_preserves_user_language_and_normalizes_place_name_script():
    captured = {}

    class IntentParser(LanguageModel):
        async def generate(self, schema, prompt, data):
            captured["prompt"] = prompt
            captured["data"] = data
            return schema(action="navigate", responseLanguage="Hindi", destination="Marathalli")

    async with httpx.AsyncClient() as http:
        model = IntentParser(http, Settings())
        intent = await model.interpret("मुझे मराठल्ली ले चलो", [], None, "Hindi")

    assert intent.destination == "Marathalli"
    assert captured["data"]["text"] == "मुझे मराठल्ली ले चलो"
    assert "Latin/Roman script" in captured["prompt"]



@pytest.mark.asyncio
async def test_gujarati_intent_parser_preserves_language_and_transliterates_place_name():
    captured = {}

    class GujaratiIntentParser(LanguageModel):
        async def generate(self, schema, prompt, data):
            captured["prompt"] = prompt
            captured["data"] = data
            return schema(action="navigate", responseLanguage="Gujarati", destination="Cubbon Park")

    async with httpx.AsyncClient() as http:
        model = GujaratiIntentParser(http, Settings())
        intent = await model.interpret("મને ક્યુબન પાર્ક લઈ જાઓ", [], None, "Gujarati")

    assert intent.action == "navigate"
    assert intent.responseLanguage == "Gujarati"
    assert intent.destination == "Cubbon Park"
    assert captured["data"]["language"] == "Gujarati"
    assert captured["data"]["text"] == "મને ક્યુબન પાર્ક લઈ જાઓ"
    assert "Gujarati" in captured["prompt"]


@pytest.mark.asyncio
async def test_gujarati_route_narration_and_live_cue_use_gujarati():
    calls = []

    class GujaratiNarrator(LanguageModel):
        async def generate(self, schema, prompt, data):
            calls.append(data)
            return schema(text="[[1]]" if len(calls) == 1 else "આગળ વધો")

    async with httpx.AsyncClient() as http:
        model = GujaratiNarrator(http, Settings())
        route_reply = await model.narrate("Cubbon Park", ["ડાબે વળો"], "Gujarati")
        live_reply = await model.navigation_cue({"event": "maneuver_approaching"}, "Gujarati")

    assert route_reply == "ડાબે વળો"
    assert live_reply == "આગળ વધો"
    assert calls[0]["language"] == "Gujarati"
    assert calls[1]["language"] == "Gujarati"


@pytest.mark.asyncio
async def test_auto_detect_mode_asks_model_to_identify_each_utterance_language():
    captured = {}

    class AutoLanguageParser(LanguageModel):
        async def generate(self, schema, prompt, data):
            captured["prompt"] = prompt
            captured["data"] = data
            return schema(action="chat", responseLanguage="Hindi", reply="नमस्ते!")

    async with httpx.AsyncClient() as http:
        model = AutoLanguageParser(http, Settings())
        intent = await model.interpret(
            "मुझे मराठल्ली ले चलो", [], None, "English",
            auto_detect_language=True,
        )

    assert intent.responseLanguage == "Hindi"
    assert captured["data"]["autoDetectLanguage"] is True
    assert "infer the language" in captured["prompt"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("language", "translation"),
    [("Marathi", "डावीकडे वळा"), ("Gujarati", "ડાબે વળો")],
)
async def test_static_localization_is_cached_and_preserves_target_language(language, translation):
    calls = []

    class Localizer(LanguageModel):
        async def generate(self, schema, prompt, data):
            calls.append(data)
            return schema(text=translation)

    async with httpx.AsyncClient() as http:
        model = Localizer(http, Settings())
        first = await model.localize("Turn left", language)
        second = await model.localize("Turn left", language)

    assert first == translation
    assert second == first
    assert len(calls) == 1
    assert calls[0]["language"] == language
