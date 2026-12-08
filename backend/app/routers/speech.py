import asyncio
import time
from typing import Literal

from fastapi import APIRouter, File, Form, Request, UploadFile, Response
from pydantic import BaseModel, Field

from ..bhashini import BhashiniError, is_configured as bhashini_is_configured, synthesize as bhashini_synthesize
from ..errors import ApiError
from ..gujarati_tts import GujaratiTtsError, is_available as gujarati_tts_is_available, synthesize as synthesize_gujarati
from ..languages import is_enabled_speech_code, language_catalog
from ..logging import api_error, api_log
from ..settings import get_settings


router = APIRouter(prefix="/api", tags=["speech"])
MAX_AUDIO_BYTES = 25 * 1024 * 1024


@router.post("/transcribe")
async def transcribe(
    request: Request,
    audio: UploadFile | None = File(default=None),
    language: str = Form(default=""),
) -> dict[str, str]:
    started_at = time.monotonic()
    if audio is None:
        raise ApiError(400, "Audio file is required.")
    if language and language != "auto" and not is_enabled_speech_code(language):
        raise ApiError(400, "Speech recognition is not enabled for the selected language yet.")

    content = await audio.read(MAX_AUDIO_BYTES + 1)
    if not content:
        raise ApiError(400, "Audio file must not be empty.")
    if len(content) > MAX_AUDIO_BYTES:
        raise ApiError(413, "Audio file must not exceed 25 MB.")

    settings = get_settings()
    groq_client = getattr(request.app.state, "groq", None)
    if groq_client is None:
        api_error("transcribe", "configuration_missing", variable="GROQ_API_KEY")
        raise ApiError(503, "API credentials for GROQ_API_KEY are missing. Please configure this key and try again.")

    api_log(
        "transcribe",
        "audio_received",
        bytes=len(content),
        mime_type=audio.content_type or "unknown",
        language=language or "auto",
        model=settings.groq_stt_model,
    )
    parameters: dict[str, object] = {
        "file": (audio.filename or "recording.webm", content),
        "model": settings.groq_stt_model,
        "response_format": "json",
    }
    if language and language != "auto":
        parameters["language"] = language

    try:
        result = await groq_client.audio.transcriptions.create(**parameters)
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        if status in (401, 403):
            api_error("transcribe", "groq_auth_failed", variable="GROQ_API_KEY", status=status)
            raise ApiError(502, "API credentials for GROQ_API_KEY are missing or incorrect. Please fix this key and try again.") from exc
        api_error(
            "transcribe",
            "groq_failed",
            duration_ms=round((time.monotonic() - started_at) * 1000),
            reason=type(exc).__name__,
        )
        raise ApiError(502, "Speech transcription service is unavailable.") from exc

    text = str(getattr(result, "text", "") or "")
    api_log(
        "transcribe",
        "completed",
        duration_ms=round((time.monotonic() - started_at) * 1000),
        transcript_characters=len(text),
    )
    return {"text": text}




class SynthesisRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    language: str = Field(min_length=2, max_length=10)
    gender: Literal["male", "female"] = "female"
    speed: float = Field(default=1.0, ge=0.1, le=1.99)


@router.get("/speech/tts-status")
async def tts_status() -> dict[str, object]:
    """Expose TTS availability without exposing provider credentials."""
    settings = get_settings()
    bhashini_ready = bhashini_is_configured(settings)
    local_gujarati_ready = settings.gujarati_tts_enabled and gujarati_tts_is_available()
    configured = bhashini_ready or local_gujarati_ready
    provider = "bhashini" if bhashini_ready else "local-gujarati" if local_gujarati_ready else None
    response: dict[str, object] = {"configured": configured, "provider": provider}
    if local_gujarati_ready and not bhashini_ready:
        response["languages"] = ["gu"]
    return response


@router.post("/synthesize")
async def synthesize_speech(request: Request, payload: SynthesisRequest) -> Response:
    settings = get_settings()
    bhashini_ready = bhashini_is_configured(settings)
    local_gujarati_ready = settings.gujarati_tts_enabled and gujarati_tts_is_available()
    if not bhashini_ready and not (payload.language == "gu" and local_gujarati_ready):
        raise ApiError(503, "Speech synthesis is not configured for the selected language.")

    language = next(
        (item for item in language_catalog() if item["code"] == payload.language),
        None,
    )
    if language is None:
        raise ApiError(400, "Unsupported speech language.")

    try:
        if payload.language == "gu" and local_gujarati_ready:
            try:
                audio = await asyncio.to_thread(
                    synthesize_gujarati,
                    payload.text,
                    voice=payload.gender,
                    speed=payload.speed,
                )
                provider = "local-gujarati"
            except GujaratiTtsError as local_exc:
                if not bhashini_ready:
                    api_error("synthesize", "local_gujarati_failed", reason=type(local_exc).__name__)
                    raise ApiError(502, "Local Gujarati speech synthesis is unavailable.") from local_exc
                audio = await bhashini_synthesize(
                    request.app.state.http, settings, text=payload.text,
                    language_code=payload.language, gender=payload.gender, speed=payload.speed,
                )
                provider = "bhashini"
        else:
            audio = await bhashini_synthesize(
                request.app.state.http,
                settings,
                text=payload.text,
                language_code=payload.language,
                gender=payload.gender,
                speed=payload.speed,
            )
            provider = "bhashini"
    except BhashiniError as exc:
        api_error("synthesize", "bhashini_failed", language=payload.language, reason=str(exc))
        raise ApiError(502, "Speech synthesis is unavailable for the selected language.") from exc

    api_log("synthesize", "completed", language=payload.language, provider=provider, audio_bytes=len(audio))
    return Response(
        content=audio,
        media_type="audio/wav",
        headers={"Cache-Control": "no-store"},
    )
