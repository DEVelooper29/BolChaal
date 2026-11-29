from fastapi.testclient import TestClient

from app.main import create_app


def test_language_catalog_lists_all_scheduled_languages_and_current_capabilities():
    response = TestClient(create_app()).get("/api/languages")

    assert response.status_code == 200
    languages = response.json()["languages"]
    assert len(languages) == 23
    enabled = {item["value"]: item for item in languages if item["enabled"]}
    assert set(enabled) == {"English", "Hindi", "Kannada"}
    assert enabled["Hindi"]["sttCode"] == "hi"
    assert enabled["Hindi"]["locale"] == "hi-IN"
    planned = next(item for item in languages if item["value"] == "Marathi")
    assert planned["nativeName"] == "मराठी"
    assert planned["enabled"] is False
    assert planned["capabilities"]["speechToText"] == "planned"
    assert planned["capabilities"]["textToSpeech"] == "unverified"
