import time

from fastapi import APIRouter, File, Form, Request, UploadFile

from ..errors import ApiError
from ..languages import is_enabled_speech_code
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

