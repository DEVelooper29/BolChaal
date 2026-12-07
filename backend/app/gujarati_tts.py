"""Local, key-free Gujarati TTS using the Indic Tiny TTS ONNX model.

The model is downloaded lazily from Hugging Face and cached on the backend host.
It runs on CPU and does not require BHASHINI credentials or PyTorch.
"""
from __future__ import annotations

import importlib.util
import io
import sys
import threading
import wave
from pathlib import Path
from typing import Any


MODEL_ID = "sulabhkatiyar/indic-tiny-tts-gujarati"
SAMPLE_RATE = 24_000

_model: Any | None = None
_model_lock = threading.RLock()


class GujaratiTtsError(RuntimeError):
    """Local Gujarati TTS is unavailable or failed."""


def is_available() -> bool:
    """Return whether the lightweight ONNX runtime dependencies are installed."""
    return all(
        importlib.util.find_spec(module) is not None
        for module in ("numpy", "onnxruntime", "huggingface_hub")
    )


def _load_model() -> Any:
    global _model
    if _model is not None:
        return _model

    with _model_lock:
        if _model is not None:
            return _model
        if not is_available():
            raise GujaratiTtsError(
                "Gujarati local TTS dependencies are not installed."
            )

        try:
            from huggingface_hub import snapshot_download

            model_dir = snapshot_download(
                repo_id=MODEL_ID,
                ignore_patterns=["*.safetensors"],
            )
            if model_dir not in sys.path:
                sys.path.insert(0, model_dir)

            from indic_tiny_tts import TinyTTSOnnx

            _model = TinyTTSOnnx.from_pretrained(model_dir)
            return _model
        except Exception as exc:
            raise GujaratiTtsError(
                "Could not load the local Gujarati speech model."
            ) from exc


def _wav_bytes(samples: Any) -> bytes:
    import numpy as np

    audio = np.asarray(samples)
    if audio.size == 0:
        raise GujaratiTtsError("The Gujarati speech model returned empty audio.")

    if audio.ndim > 1:
        audio = audio.reshape(-1)

    if np.issubdtype(audio.dtype, np.integer):
        pcm = np.clip(audio, -32768, 32767).astype("<i2", copy=False)
    else:
        audio = np.nan_to_num(audio.astype(np.float32), nan=0.0, posinf=1.0, neginf=-1.0)
        pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2")

    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return output.getvalue()


def synthesize(text: str, *, voice: str = "female", speed: float = 1.0) -> bytes:
    """Synthesize Gujarati script into 24 kHz mono WAV bytes."""
    if voice not in {"male", "female"}:
        raise GujaratiTtsError("Unsupported Gujarati voice.")
    try:
        with _model_lock:
            model = _load_model()
            samples = model.synthesize(text, voice=voice, speed=speed)
            return _wav_bytes(samples)
    except GujaratiTtsError:
        raise
    except Exception as exc:
        raise GujaratiTtsError("Local Gujarati speech synthesis failed.") from exc
