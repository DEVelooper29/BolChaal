import base64

import httpx
import pytest
from pydantic import SecretStr

from app.bhashini import BhashiniError, is_configured, synthesize
from app.settings import Settings


def settings() -> Settings:
    return Settings(
        bhashini_user_id="integrator-user",
        bhashini_ulca_api_key=SecretStr("ulca-secret"),
        bhashini_inference_api_key=SecretStr("inference-secret"),
        bhashini_pipeline_id="test-pipeline",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("language_code", "spoken_text"),
    [("mr", "डावीकडे वळा"), ("gu", "ડાબે વળો")],
)
async def test_bhashini_tts_uses_server_credentials_and_returns_audio_bytes(language_code, spoken_text):
    calls = []
    wav_bytes = b"RIFF-test-wav"

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.host == "meity-auth.ulcacontrib.org":
            assert request.headers["userID"] == "integrator-user"
            assert request.headers["ulcaApiKey"] == "ulca-secret"
            return httpx.Response(200, json={
                "pipelineResponseConfig": [{
                    "taskType": "tts",
                    "config": [{
                        "serviceId": "indic-tts-test",
                        "language": {"sourceLanguage": language_code},
                    }],
                }],
                "pipelineInferenceAPIEndPoint": {
                    "callbackUrl": "https://dhruva-api.bhashini.gov.in/services/inference/pipeline",
                },
            })

        assert request.headers["Authorization"] == "inference-secret"
        body = request.read().decode()
        assert f'"sourceLanguage":"{language_code}"' in body
        assert '"serviceId":"indic-tts-test"' in body
        return httpx.Response(200, json={
            "pipelineResponse": [{
                "taskType": "tts",
                "audio": [{"audioContent": base64.b64encode(wav_bytes).decode()}],
            }],
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await synthesize(
            client, settings(), text=spoken_text, language_code=language_code,
        )

    assert result == wav_bytes
    assert len(calls) == 2
    assert is_configured(settings())


@pytest.mark.asyncio
async def test_bhashini_tts_rejects_language_missing_from_selected_pipeline():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={
            "pipelineResponseConfig": [{
                "taskType": "tts",
                "config": [{
                    "serviceId": "indic-tts-test",
                    "language": {"sourceLanguage": "hi"},
                }],
            }],
            "pipelineInferenceAPIEndPoint": {
                "callbackUrl": "https://dhruva-api.bhashini.gov.in/services/inference/pipeline",
            },
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(BhashiniError):
            await synthesize(client, settings(), text="Bonjour", language_code="fr")


def test_bhashini_is_not_configured_without_all_server_keys():
    assert not is_configured(Settings(
        bhashini_user_id=None,
        bhashini_ulca_api_key=None,
        bhashini_inference_api_key=None,
    ))
