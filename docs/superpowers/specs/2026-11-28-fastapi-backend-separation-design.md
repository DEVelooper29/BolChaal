# FastAPI Backend Separation Design

## Intent

BolChaal is currently a single Next.js application in which the browser UI and five server endpoints live in the same project. The repository will be reorganized so the existing Next.js user interface remains intact while all server behavior runs in a standalone Python FastAPI application. This creates a clear frontend/backend boundary without changing the product's voice-navigation workflow.

## Goals

- Put the Next.js application and all browser-facing TypeScript code under `frontend/`.
- Put a Python FastAPI application under `backend/`.
- Port all five existing API capabilities: transcription, intent understanding, destination search, route calculation, and narration.
- Preserve current response shapes, errors, fallback behavior, privacy-conscious logging, and external-service integrations.
- Let the frontend continue calling `/api/*` while Next.js rewrites those requests to FastAPI using a configurable backend URL.
- Provide dependency manifests, environment examples, tests, and run instructions for both applications.
- Keep the existing Supabase SQL files available at repository level because they describe shared infrastructure rather than frontend implementation.

## Non-goals

- Redesigning the user interface or changing the navigation flow.
- Adding authentication, continuous GPS tracking, rerouting, or other deferred product features.
- Changing Supabase tables or fuzzy-search functions.
- Replacing Groq, Ollama, Nominatim, OSRM, Leaflet, or browser speech synthesis.
- Containerizing or deploying the applications unless a minimal configuration is necessary to verify the split.

## Anti-goals

- Leaving production server logic in Next.js route handlers.
- Exposing Groq credentials or backend-only Supabase access in browser bundles.
- Silently changing API contracts in a way that breaks the current UI.
- Duplicating business logic across TypeScript and Python.

## Current System

The root Next.js project contains the UI in `app/`, a Leaflet component in `components/`, shared types in `types/`, and server integrations in `app/api/` and `lib/`. The API surface is:

- `POST /api/transcribe`
- `POST /api/understand`
- `GET /api/destination`
- `POST /api/route`
- `POST /api/narrate`

The backend logic uses Groq for Whisper and LLM calls, Ollama as the LLM fallback, Supabase RPCs for local place search, Nominatim for external place search, and OSRM for routing. Route responses may be enriched with nearby Supabase landmarks.

## Chosen Architecture

The repository will have this top-level shape:

```text
BolChaal/
  frontend/                 # Next.js application, browser code only
  backend/                  # FastAPI application and Python tests
  docs/
  supabase-schema.sql
  supabase-fuzzy-search.sql
  README.md
  .gitignore
```

The FastAPI app will use an application package such as `backend/app/`, with routers separated from services and Pydantic request/response models. A small settings module will read environment variables. An application factory or exported app will make testing straightforward.

The Next.js config will rewrite `/api/:path*` to `${BACKEND_URL}/api/:path*`, defaulting to `http://127.0.0.1:8000` for local development. Browser code will retain its relative `/api/*` fetches. `BACKEND_URL` is server-side configuration and will not be exposed in the client bundle. FastAPI may also enable configurable CORS for direct development access, but rewrites are the primary browser path.

## Backend Responsibilities

- Validate JSON bodies, query parameters, multipart uploads, languages, and coordinate values with FastAPI/Pydantic.
- Return the existing camelCase JSON fields so the frontend requires no behavioral rewrite.
- Stream or buffer uploaded audio safely and submit it to Groq without persisting recordings.
- Reproduce the Groq-first/Ollama-fallback generation behavior, including validation of intent JSON.
- Use the Supabase Python client for the existing RPC and table queries when configured.
- Use an async HTTP client for Nominatim, OSRM, Ollama, and any HTTP-based service calls, with explicit timeouts and checked responses.
- Preserve log redaction: do not log API keys, audio, transcripts, destination names, or precise coordinates.
- Close shared HTTP clients through FastAPI lifespan handling where applicable.
- Expose a lightweight health endpoint for operational verification without testing external dependencies.

## Frontend Responsibilities

- Continue rendering the current Next.js/React UI and Leaflet map.
- Continue capturing microphone and geolocation data in the browser.
- Continue browser-native speech synthesis.
- Continue using shared TypeScript UI types locally; backend models are authoritative only at the HTTP boundary.
- Proxy API requests through the configured Next.js rewrite.

## Error and Compatibility Strategy

FastAPI handlers will use explicit HTTP errors or centralized exception handling so existing status families and `{ "error": "..." }` payloads remain compatible. External dependency failures will remain gateway/server errors rather than successful empty responses. Python models will alias snake_case internals to current camelCase wire fields where helpful.

The implementation may improve malformed encoding already present in tracked prose or UI strings only when moving those files, without changing the intended wording.

## Verification

- Backend unit/API tests will cover health, validation failures, and representative successful endpoint behavior with external services mocked.
- Frontend production build and TypeScript checks must pass from `frontend/`.
- Backend tests and a Python syntax/import check must pass from `backend/`.
- A smoke check will verify Next.js rewrite configuration targets the FastAPI URL and that no `app/api` handlers remain in the frontend.
- The root README will document installation, environment setup, and running both development servers.

## Approaches Considered

### 1. Direct browser calls to FastAPI

The frontend would use `NEXT_PUBLIC_API_URL` and call FastAPI directly. This creates the most explicit runtime boundary, but adds CORS and environment-specific public URL configuration to every browser deployment.

### 2. Next.js rewrites to FastAPI — selected

The browser keeps using relative `/api/*` URLs and Next.js forwards them to FastAPI via `BACKEND_URL`. This preserves the current frontend contract, minimizes UI changes, and avoids normal browser CORS issues while keeping the services independently runnable and deployable.

## Builder Calls

- Use modern supported FastAPI, Pydantic, HTTPX, Groq Python SDK, and Supabase Python packages with a conventional dependency file. Exact compatible versions are left to implementation and captured in the manifest.
- Organize routers and services by responsibility rather than placing the entire port in one module.
- Keep SQL files at the repository root and keep root-level documentation focused on operating the two applications.
- Add only configuration files that materially help install, test, or run the split applications.

