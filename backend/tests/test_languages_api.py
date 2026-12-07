from fastapi.testclient import TestClient

from app.main import create_app


def test_language_catalog_lists_all_scheduled_languages_and_current_capabilities():
    response = TestClient(create_app()).get("/api/languages")

    assert response.status_code == 200
    languages = response.json()["languages"]
    assert len(languages) == 23
    enabled = {item["value"]: item for item in languages if item["enabled"]}
    assert set(enabled) == {"English", "Hindi", "Kannada", "Gujarati"}
    assert enabled["Hindi"]["sttCode"] == "hi"
    assert enabled["Hindi"]["locale"] == "hi-IN"
    assert enabled["Gujarati"]["code"] == "gu"
    assert enabled["Gujarati"]["nativeName"] == "ગુજરાતી"
    assert enabled["Gujarati"]["locale"] == "gu-IN"
    assert enabled["Gujarati"]["script"] == "Gujr"
    assert enabled["Gujarati"]["sttCode"] == "gu"
    assert enabled["Gujarati"]["capabilities"]["speechToText"] == "available"
    assert enabled["Gujarati"]["capabilities"]["textToSpeech"] == "device-dependent"
    planned = next(item for item in languages if item["value"] == "Marathi")
    assert planned["nativeName"] == "मराठी"
    assert planned["sttCode"] == "mr"  # ISO-639-1 hint is recorded but not yet enabled.
    assert planned["enabled"] is False
    assert planned["capabilities"]["speechToText"] == "planned"
    assert planned["capabilities"]["textToSpeech"] == "unverified"


def test_language_is_not_selectable_until_every_required_capability_is_ready():
    from app.languages import is_selectable

    partial = {
        "speechToText": "available",
        "intentUnderstanding": "available",
        "navigationText": "planned",
        "textToSpeech": "device-dependent",
    }
    complete = {
        "speechToText": "available",
        "intentUnderstanding": "available",
        "navigationText": "available",
        "textToSpeech": "device-dependent",
    }

    assert is_selectable(partial) is False
    assert is_selectable(complete) is True
