"""Server-side adapter for BHASHINI's configurable TTS pipeline.

All BHASHINI credentials remain on the backend. The browser receives audio bytes only.
"""
from __future__ import annotations

import base64
from typing import Any

import httpx

from .settings import Settings

_CONFIG_URL = "https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline"
_DEFAULT_COMPUTE_URL = "https://dhruva-api.bhashini.gov.in/services/inference/pipeline"
_TTS_CONFIG_CACHE: dict[tuple[str, str, str], tuple[str, str]] = {}


class BhashiniError(Exception):
    """A safe-to-log BHASHINI integration failure."""


def is_configured(settings: Settings) -> bool:
    return bool(
        settings.bhashini_user_id
        and settings.bhashini_ulca_api_key
        and settings.bhashini_inference_api_key
        and settings.bhashini_pipeline_id
    )


async def _tts_service(
    client: httpx.AsyncClient, settings: Settings, language_code: str
) -> tuple[str, str]:
    cache_key = (
        settings.bhashini_user_id or "",
        settings.bhashini_pipeline_id,
        language_code,
    )
    if cache_key in _TTS_CONFIG_CACHE:
        return _TTS_CONFIG_CACHE[cache_key]

    try:
        response = await client.post(
            _CONFIG_URL,
            headers={
                "Content-Type": "application/json",
                "userID": settings.bhashini_user_id or "",
                "ulcaApiKey": settings.bhashini_ulca_api_key.get_secret_value(),
            },
            json={
                "pipelineTasks": [
                    {
                        "taskType": "tts",
                        "config": {"language": {"sourceLanguage": language_code}},
                    }
                ],
                "pipelineRequestConfig": {"pipelineId": settings.bhashini_pipeline_id},
            },
            timeout=20,
        )
        response.raise_for_status()
        payload: dict[str, Any] = response.json()
        task = next(
            item for item in payload.get("pipelineResponseConfig", [])
            if item.get("taskType") == "tts"
        )
        configs = task.get("config") or []
        if isinstance(configs, dict):
            configs = [configs]
        selected = next(
            item for item in configs
            if (item.get("language") or {}).get("sourceLanguage") == language_code
        )
        service_id = selected["serviceId"]
        compute_url = (
            payload.get("pipelineInferenceAPIEndPoint", {}).get("callbackUrl")
            or _DEFAULT_COMPUTE_URL
        )
        if not isinstance(service_id, str) or not service_id:
            raise ValueError("Missing TTS service identifier")
    except (httpx.HTTPError, ValueError, KeyError, StopIteration, TypeError) as exc:
        raise BhashiniError("BHASHINI could not provide a TTS model for this language.") from exc

    _TTS_CONFIG_CACHE[cache_key] = (service_id, compute_url)
    return service_id, compute_url


async def synthesize(
    client: httpx.AsyncClient,
    settings: Settings,
    *,
    text: str,
    language_code: str,
    gender: str = "female",
    speed: float = 1.0,
) -> bytes:
    """Return synthesized WAV bytes for one supported language."""
    if not is_configured(settings):
        raise BhashiniError("BHASHINI speech synthesis is not configured.")

    service_id, compute_url = await _tts_service(client, settings, language_code)
    try:
        response = await client.post(
            compute_url,
            headers={
                "Authorization": settings.bhashini_inference_api_key.get_secret_value(),
                "Content-Type": "application/json",
            },
            json={
                "pipelineTasks": [
                    {
                        "taskType": "tts",
                        "config": {
                            "serviceId": service_id,
                            "language": {"sourceLanguage": language_code},
                            "gender": gender,
                            "speed": speed,
                            "samplingRate": 22050,
                        },
                    }
                ],
                "inputData": {"input": [{"source": text}]},
            },
            timeout=30,
        )
        response.raise_for_status()
        payload = response.json()
        audio = payload["pipelineResponse"][0]["audio"][0]["audioContent"]
        if not isinstance(audio, str) or not audio:
            raise ValueError("Missing synthesized audio")
        return base64.b64decode(audio, validate=True)
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise BhashiniError("BHASHINI speech synthesis failed for this language.") from exc
