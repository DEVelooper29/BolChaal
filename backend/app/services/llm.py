import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import httpx

from ..settings import get_settings


@dataclass(frozen=True)
class GenerationResult:
    text: str
    provider: Literal["groq", "ollama"]


async def generate_with_fallback(
    system: str,
    prompt: str,
    *,
    temperature: float = 0.2,
    validator: Callable[[str], bool] | None = None,
    json_mode: bool = False,
    client: httpx.AsyncClient | None = None,
) -> GenerationResult:
    settings = get_settings()
    owns_client = client is None
    http = client or httpx.AsyncClient()
    try:
        if settings.groq_api_key:
            try:
                payload: dict[str, object] = {
                    "model": settings.groq_llm_model,
                    "temperature": temperature,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": prompt},
                    ],
                }
                if json_mode:
                    payload["response_format"] = {"type": "json_object"}
                response = await http.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={
                        "Authorization": (
                            f"Bearer {settings.groq_api_key.get_secret_value()}"
                        ),
                        "Content-Type": "application/json",
                    },
                    json=payload,
                    timeout=20.0,
                )
                if response.is_success:
                    data = response.json()
                    text = str(
                        data.get("choices", [{}])[0]
                        .get("message", {})
                        .get("content", "")
                    ).strip()
                    if text and (validator is None or validator(text)):
                        return GenerationResult(text=text, provider="groq")
            except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
                pass

        ollama_response = await http.post(
            f"{settings.ollama_base_url.rstrip('/')}/api/chat",
            json={
                "model": settings.ollama_model,
                "stream": False,
                **({"format": "json"} if json_mode else {}),
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": prompt},
                ],
                "options": {"temperature": temperature},
            },
            timeout=90.0,
        )
        if not ollama_response.is_success:
            raise RuntimeError(
                "Local Ollama request failed. Check that Ollama is running and the "
                "configured model is installed."
            )
        data = ollama_response.json()
        text = re.sub(
            r"<think>[\s\S]*?</think>", "", str(data.get("message", {}).get("content", ""))
        ).strip()
        if not text or (validator is not None and not validator(text)):
            raise RuntimeError("Both Groq and the local model returned unusable output.")
        return GenerationResult(text=text, provider="ollama")
    except (httpx.HTTPError, ValueError) as exc:
        raise RuntimeError("Local Ollama request failed.") from exc
    finally:
        if owns_client:
            await http.aclose()

