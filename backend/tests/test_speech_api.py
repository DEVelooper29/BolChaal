import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import get_settings


class FakeTranscriptions:
    def __init__(self, result: str | Exception) -> None:
        self.result = result
        self.calls: list[dict[str, object]] = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        if isinstance(self.result, Exception):
            raise self.result
        return SimpleNamespace(text=self.result)


class FakeGroq:
    def __init__(self, result: str | Exception) -> None:
        self.transcriptions = FakeTranscriptions(result)
        self.audio = SimpleNamespace(transcriptions=self.transcriptions)


def make_client(monkeypatch, result: str | Exception = "turn left"):
    fake = FakeGroq(result)
    monkeypatch.setenv("GROQ_API_KEY", "gsk-test")
    get_settings.cache_clear()
    application = create_app()
    application.state.groq = fake
    return TestClient(application), fake


def test_missing_audio_part_returns_error(monkeypatch) -> None:
    client, _ = make_client(monkeypatch)

    response = client.post("/api/transcribe", data={"language": "en"})

    assert response.status_code == 400
    assert set(response.json()) == {"error"}
    assert "audio" in response.json()["error"].lower()


def test_empty_audio_is_rejected(monkeypatch) -> None:
    client, fake = make_client(monkeypatch)

    response = client.post(
        "/api/transcribe", files={"audio": ("empty.webm", b"", "audio/webm")}
    )

    assert response.status_code == 400
    assert response.json() == {"error": "Audio file must not be empty."}
    assert fake.transcriptions.calls == []


def test_oversized_audio_is_rejected(monkeypatch) -> None:
    client, fake = make_client(monkeypatch)

    response = client.post(
        "/api/transcribe",
        files={"audio": ("large.webm", b"x" * (25 * 1024 * 1024 + 1), "audio/webm")},
    )

    assert response.status_code == 413
    assert "25 MB" in response.json()["error"]
    assert fake.transcriptions.calls == []


def test_successful_transcription_passes_language_and_named_file(
    monkeypatch, caplog
) -> None:
    client, fake = make_client(monkeypatch, "private transcript")
    audio = b"private-audio-bytes"

    with caplog.at_level(logging.INFO):
        response = client.post(
            "/api/transcribe",
            data={"language": "kn"},
            files={"audio": ("voice.webm", audio, "audio/webm")},
        )

    assert response.status_code == 200
    assert response.json() == {"text": "private transcript"}
    call = fake.transcriptions.calls[0]
    assert call["language"] == "kn"
    assert call["model"] == "whisper-large-v3-turbo"
    assert call["file"][0] == "voice.webm"
    assert call["file"][1] == audio
    assert "private-audio-bytes" not in caplog.text
    assert "private transcript" not in caplog.text


def test_gujarati_transcription_passes_gu_language_hint(monkeypatch) -> None:
    client, fake = make_client(monkeypatch, "મને ક્યુબન પાર્ક લઈ જાઓ")

    response = client.post(
        "/api/transcribe",
        data={"language": "gu"},
        files={"audio": ("voice.webm", b"gujarati-audio", "audio/webm")},
    )

    assert response.status_code == 200
    assert response.json() == {"text": "મને ક્યુબન પાર્ક લઈ જાઓ"}
    assert fake.transcriptions.calls[0]["language"] == "gu"
    assert fake.transcriptions.calls[0]["model"] == "whisper-large-v3-turbo"


def test_invalid_groq_credentials_identified(monkeypatch) -> None:
    class Unauthorized(Exception):
        status_code = 401

    client, _ = make_client(monkeypatch, Unauthorized('private authentication details'))
    response = client.post('/api/transcribe', files={'audio': ('voice.webm', b'audio', 'audio/webm')})
    assert response.status_code == 502
    assert 'GROQ_API_KEY' in response.json()['error']
    assert 'private authentication details' not in response.text


def test_transcription_provider_failure_returns_gateway_error(monkeypatch) -> None:
    client, _ = make_client(monkeypatch, RuntimeError("provider unavailable"))

    response = client.post(
        "/api/transcribe", files={"audio": ("voice.webm", b"audio", "audio/webm")}
    )

    assert response.status_code == 502
    assert response.json() == {"error": "Speech transcription service is unavailable."}


def test_unreleased_speech_language_is_rejected_before_provider_call(monkeypatch) -> None:
    client, fake = make_client(monkeypatch)

    response = client.post(
        "/api/transcribe",
        data={"language": "mr"},
        files={"audio": ("voice.webm", b"audio", "audio/webm")},
    )

    assert response.status_code == 400
    assert response.json() == {
        "error": "Speech recognition is not enabled for the selected language yet."
    }
    assert fake.transcriptions.calls == []



def test_auto_detection_does_not_force_a_language_hint(monkeypatch) -> None:
    client, fake = make_client(monkeypatch, "मुझे मराठल्ली ले चलो")

    response = client.post(
        "/api/transcribe",
        files={"audio": ("voice.webm", b"audio", "audio/webm")},
    )

    assert response.status_code == 200
    assert response.json() == {"text": "मुझे मराठल्ली ले चलो"}
    call = fake.transcriptions.calls[0]
    assert "language" not in call
    assert call["model"] == "whisper-large-v3-turbo"


def test_local_gujarati_tts_works_without_bhashini_credentials(monkeypatch) -> None:
    from app.routers import speech

    monkeypatch.setenv("BHASHINI_USER_ID", "")
    monkeypatch.setenv("BHASHINI_ULCA_API_KEY", "")
    monkeypatch.setenv("BHASHINI_INFERENCE_API_KEY", "")
    monkeypatch.setattr(speech, "gujarati_tts_is_available", lambda: True)
    monkeypatch.setattr(
        speech,
        "synthesize_gujarati",
        lambda text, **kwargs: b"RIFF-local-gujarati-audio",
    )
    client, _ = make_client(monkeypatch)

    status = client.get("/api/speech/tts-status")
    response = client.post(
        "/api/synthesize",
        json={"text": "ડાબે વળો", "language": "gu", "gender": "female", "speed": 0.92},
    )

    assert status.status_code == 200
    assert status.json() == {
        "configured": True,
        "provider": "local-gujarati",
        "languages": ["gu"],
    }
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert response.content == b"RIFF-local-gujarati-audio"


def test_multilingual_tts_reports_unconfigured_without_any_provider(monkeypatch) -> None:
    from app.routers import speech

    monkeypatch.setattr(speech, "gujarati_tts_is_available", lambda: False)
    monkeypatch.setenv("BHASHINI_USER_ID", "")
    monkeypatch.setenv("BHASHINI_ULCA_API_KEY", "")
    monkeypatch.setenv("BHASHINI_INFERENCE_API_KEY", "")
    client, _ = make_client(monkeypatch)

    status = client.get("/api/speech/tts-status")
    synthesis = client.post(
        "/api/synthesize",
        json={"text": "Turn left", "language": "en"},
    )

    assert status.status_code == 200
    assert status.json() == {"configured": False, "provider": None}
    assert synthesis.status_code == 503
    assert synthesis.json() == {
        "error": "Speech synthesis is not configured for the selected language."
    }
