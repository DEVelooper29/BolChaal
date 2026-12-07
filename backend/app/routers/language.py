import json
import time

from fastapi import APIRouter

from ..errors import ApiError
from ..logging import api_error, api_log
from ..models import NarrateRequest, UnderstandRequest
from ..services.llm import generate_with_fallback


router = APIRouter(prefix="/api", tags=["language"])

UNDERSTAND_SYSTEM = """You are the intent parser for BolChaal, a voice-first navigation assistant. Return ONLY valid JSON with keys intent, destination, locality, language, clarification. Supported intents: GET_ROUTE, REPEAT_DIRECTIONS, GET_DISTANCE, CHANGE_DESTINATION, UNKNOWN. Extract the destination exactly as understood; do not invent a place. locality should be Siddapura, Bengaluru if the user says Siddapura or gives no locality and the app's default area is Siddapura. language must be one of Gujarati, Kannada, Hindi, English, or the language spoken. If no destination is clear, set intent UNKNOWN and ask one short clarification in the user's language. Do not provide navigation instructions."""


def _valid_json(value: str) -> bool:
    try:
        return isinstance(json.loads(value), dict)
    except (json.JSONDecodeError, TypeError):
        return False


@router.post("/understand")
async def understand(body: UnderstandRequest) -> dict[str, object]:
    started_at = time.monotonic()
    api_log(
        "understand",
        "transcript_received",
        characters=len(body.text),
        has_previous_destination=bool(body.previous_destination),
    )
    try:
        result = await generate_with_fallback(
            UNDERSTAND_SYSTEM,
            json.dumps(
                {
                    "transcript": body.text,
                    "previousDestination": body.previous_destination,
                },
                ensure_ascii=False,
            ),
            temperature=0.1,
            validator=_valid_json,
            json_mode=True,
        )
        parsed = json.loads(result.text)
        parsed["provider"] = result.provider
        api_log(
            "understand",
            "completed",
            provider=result.provider,
            intent=parsed.get("intent", "unknown"),
            duration_ms=round((time.monotonic() - started_at) * 1000),
        )
        return parsed
    except Exception as exc:
        api_error(
            "understand",
            "failed",
            duration_ms=round((time.monotonic() - started_at) * 1000),
            reason=type(exc).__name__,
        )
        raise ApiError(502, str(exc) or "Could not understand the request.") from exc


@router.post("/narrate")
async def narrate(body: NarrateRequest) -> dict[str, str]:
    language_name = body.language
    system = f"""You are BolChaal, a concise spoken navigation assistant. Respond only in {language_name}. Produce 2-4 short, natural sentences suitable for text-to-speech. Use ONLY the supplied route steps and landmarks. Never invent road names, turns, landmarks, traffic, or facts. If no landmarks are supplied, use the supplied route steps only. Mention the destination and approximate distance/time. Do not use markdown, lists, or emojis."""
    prompt = json.dumps(
        {
            "destination": body.destination,
            "landmarkReference": body.landmark_reference,
            "distanceMeters": body.distance_meters,
            "durationSeconds": body.duration_seconds,
            "steps": [
                step.model_dump(by_alias=True, exclude_none=True)
                for step in body.steps[:5]
            ],
            "landmarks": [
                landmark.model_dump(by_alias=True, exclude_none=True)
                for landmark in body.landmarks
            ],
        },
        ensure_ascii=False,
    )
    try:
        result = await generate_with_fallback(
            system, prompt, temperature=0.25
        )
        return {"text": result.text, "provider": result.provider}
    except Exception as exc:
        api_error("narrate", "failed", reason=type(exc).__name__)
        raise ApiError(502, str(exc) or "Could not generate spoken directions.") from exc

