# BHASHINI speech setup for BolChaal

BolChaal can use BHASHINI for server-side text-to-speech. The browser calls BolChaal's backend; BHASHINI credentials are never sent to the browser.

## 1. Get BHASHINI credentials

Register on the [BHASHINI developer portal](https://bhashini-developer-portal.bhashini.co.in/) as an individual developer and complete the account approval process. Retrieve these values from the dashboard:

- User ID
- ULCA API Key
- Inference API Key

Access is subject to BHASHINI's onboarding and approval process.

## 2. Configure the backend on Render

Open the BolChaal **backend** Render service, then add these environment variables:

| Variable | Value |
| --- | --- |
| `BHASHINI_USER_ID` | Your BHASHINI User ID |
| `BHASHINI_ULCA_API_KEY` | Your ULCA API Key |
| `BHASHINI_INFERENCE_API_KEY` | Your Inference API Key |
| `BHASHINI_PIPELINE_ID` | `64392f96daac500b55c543cd` (Initial Pipeline Models; replace if your account uses another approved TTS pipeline) |

Save the changes and redeploy the backend. Do not put these values in the frontend, Vercel environment, source code, or Git.

The pipeline ID is configurable because available models and language coverage depend on the pipeline. The backend asks the pipeline configuration endpoint for the selected language's TTS service before generating speech.

## 3. Verify the backend

Check the provider status:

```http
GET /api/speech/tts-status
```

With credentials configured, the response reports `configured: true`. This confirms only that the required credentials are present; it does not guarantee that every language is supported by the chosen pipeline.

Try synthesis with Gujarati after confirming that your selected pipeline advertises a Gujarati TTS service:

```http
POST /api/synthesize
Content-Type: application/json

{
  "text": "ડાબે વળો",
  "language": "gu",
  "gender": "female",
  "speed": 0.92
}
```

A successful response is WAV audio. For Gujarati, BolChaal sends language code `gu` and expects the selected pipeline to expose a Gujarati TTS service. If the pipeline does not expose that service, the endpoint returns a safe error and the frontend falls back to a compatible browser Gujarati voice when available.

## 4. Language rollout checklist

Before enabling a language in the BolChaal dropdown, validate the full path with real recordings and a real route:

1. Speech recognition: native-script speech, common accents, code-mixing, and noisy conditions.
2. Intent understanding: destination, locality, follow-up, confirmation, cancellation, and conversational questions.
3. Destination resolution: common local spellings, Romanized spellings, and pronunciation variants resolve to the intended landmark.
4. Navigation text: route-ready prompt, turns, landmarks, rerouting, distance, errors, and arrival are natural and factually correct.
5. Speech output: the selected BHASHINI pipeline has a voice for the language and the spoken road/landmark names are understandable.

The 19 remaining planned languages remain disabled until these checks have been completed. A successful provider configuration or a language's appearance in a provider catalogue is not by itself an end-to-end language certification.

## Gujarati TTS without BHASHINI credentials

Gujarati can use the local CPU-based ONNX model `sulabhkatiyar/indic-tiny-tts-gujarati` instead of BHASHINI. The backend downloads the model from Hugging Face on the first Gujarati synthesis request and caches it on the host. It provides male and female voices and emits 24 kHz mono WAV audio. See the [model card and licence](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-gujarati).

The runtime dependencies are installed from `backend/requirements.txt` or automatically in the backend Docker image. For a local source setup, install the backend requirements with `python -m pip install -r requirements.txt` from the `backend` directory.

```powershell
uv pip install -r requirements.txt
```

Set `GUJARATI_TTS_ENABLED=false` to disable the local provider. The first Gujarati audio request requires internet access to download roughly 90 MB of ONNX model data; later requests reuse the cached model. The model runs on CPU and does not need PyTorch or a GPU. This local model handles Gujarati only. Other languages continue using BHASHINI when configured or a matching browser voice when available.

Attribution: Indic Tiny TTS: Gujarati by Sulabh Katiyar (CC BY 4.0 acoustic weights), trained using AI4Bharat's Rasa Gujarati speech data (CC BY 4.0). The ONNX vocoder uses Vocos weights (MIT); the model's code is MIT. See the [model card's full licence and third-party notices](https://huggingface.co/sulabhkatiyar/indic-tiny-tts-gujarati#licence).

Browser fallback is deliberately strict for Gujarati: BolChaal no longer silently uses the computer's default (often English) voice when a `gu-IN` voice is missing.
