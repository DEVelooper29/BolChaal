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

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply), base_url="https://backend.example") as http:
        tools = NavigationTools(http)
        with pytest.raises(ToolError) as error:
            await tools.search_destination('mall', '')
    assert error.value.credential_message is not None
    assert 'SUPABASE_SECRET_KEY' in error.value.credential_message


def test_hindi_number_speech_uses_hindi_words():
    from bolchaal_agent.hindi import hindi_numeric_text, hindi_number

    assert hindi_number(0) == "शून्य"
    assert hindi_number(21) == "इक्कीस"
    assert hindi_number(125) == "एक सौ पच्चीस"
    assert hindi_number(1_250) == "एक हज़ार दो सौ पचास"
    assert hindi_number(150_000) == "एक लाख पचास हज़ार"
    assert hindi_number(12_345_678) == "एक करोड़ तेईस लाख पैंतालीस हज़ार छह सौ अठहत्तर"
    assert hindi_numeric_text("अगले मोड़ पर 250 मीटर और 1.5 km है।") == (
        "अगले मोड़ पर दो सौ पचास मीटर और एक दशमलव पाँच km है।"
    )


@pytest.mark.asyncio
async def test_place_names_are_transliterated_and_cached_for_hindi():
    calls = []

    class TransliteratingModel(LanguageModel):
        async def generate(self, schema, prompt, data):
            calls.append(data)
            return schema(names=["सिद्धापुरा बस स्टॉप", "ब्रुकफील्ड मॉल"])

    async with httpx.AsyncClient() as http:
        model = TransliteratingModel(http, Settings())
        names = ["Siddapura Bus Stop", "Brookfield Mall"]
        first = await model.transliterate_names(names)
        second = await model.transliterate_names(names)

    assert first == {
        "Siddapura Bus Stop": "सिद्धापुरा बस स्टॉप",
        "Brookfield Mall": "ब्रुकफील्ड मॉल",
    }
    assert second == first
    assert len(calls) == 1
    assert calls[0]["names"] == names


def test_language_registry_accepts_planned_languages_without_enabling_them():
    from uuid import uuid4

    from bolchaal_agent.directions import localized
    from bolchaal_agent.models import Turn

    turn = Turn(sessionId=uuid4(), turnId=uuid4(), language="Marathi")
    assert turn.language == "Marathi"
    assert localized("Marathi", "Hello", "नमस्ते", "ನಮಸ್ಕಾರ") == "Hello"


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
async def test_static_localization_is_cached_and_preserves_target_language():
    calls = []

    class Localizer(LanguageModel):
        async def generate(self, schema, prompt, data):
            calls.append(data)
            return schema(text="डावीकडे वळा")

    async with httpx.AsyncClient() as http:
        model = Localizer(http, Settings())
        first = await model.localize("Turn left", "Marathi")
        second = await model.localize("Turn left", "Marathi")

    assert first == "डावीकडे वळा"
    assert second == first
    assert len(calls) == 1
    assert calls[0]["language"] == "Marathi"
