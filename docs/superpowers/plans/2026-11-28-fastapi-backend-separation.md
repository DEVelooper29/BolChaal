# FastAPI Backend Separation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separate BolChaal into a Next.js frontend and a Python FastAPI backend while preserving every existing API contract and navigation behavior.

**Architecture:** Move the existing Next.js UI into `frontend/` and proxy its relative `/api/*` requests to a standalone FastAPI service through `BACKEND_URL`. Build the backend as focused FastAPI routers backed by typed models and async service modules for Groq/Ollama, Supabase/Nominatim, and OSRM, with external calls mocked in API tests.

**Tech Stack:** Next.js 15, React 19, TypeScript, FastAPI, Pydantic, HTTPX, Groq Python SDK, Supabase Python SDK, pytest

**Spec:** `docs/superpowers/specs/2026-11-28-fastapi-backend-separation-design.md`

## Global Constraints

- Keep all browser-facing Next.js and TypeScript code under `frontend/`; leave no production route handlers in `frontend/app/api`.
- Keep all Python application and test code under `backend/`.
- Preserve the five existing `/api/*` endpoint paths, HTTP method contracts, camelCase response fields, fallback behavior, and `{ "error": "..." }` error shape.
- Keep Supabase SQL files at repository root and do not modify the schema or fuzzy-search functions.
- Never expose Groq credentials or backend-only Supabase access in browser bundles.
- Never log API keys, uploaded audio, transcript text, destination names, or precise coordinates.
- Do not redesign the UI or add product features beyond a dependency-free health endpoint.

## Review Focus

- A malformed JSON body must return an API-compatible 4xx JSON error rather than FastAPI's default schema or an HTML response; pin this in Task 2.
- Missing or non-finite coordinates must be rejected before OSRM is called; pin this in Task 4.
- An unavailable Groq service must fall back to Ollama for generation but produce a gateway error when both fail; pin this in Task 3.
- Ambiguous or relational destination queries must preserve current Supabase result preference and must not silently select a result; pin search behavior in Task 4 and retain frontend handling in Task 5.
- Proxy configuration must not leak `BACKEND_URL` into client-side variables and must correctly forward multipart uploads; pin configuration and smoke verification in Task 5.

---

### Task 1: FastAPI application foundation

**Files:**
- Create: `backend/pyproject.toml`
- Create: `backend/.env.example`
- Create: `backend/app/__init__.py`
- Create: `backend/app/main.py`
- Create: `backend/app/settings.py`
- Create: `backend/app/logging.py`
- Create: `backend/tests/conftest.py`
- Create: `backend/tests/test_health.py`
- Modify: `.gitignore`

**Interfaces:**
- Produces: `app.main.create_app() -> FastAPI`, exported `app`, cached `app.settings.get_settings() -> Settings`, and redacted `api_log(route: str, event: str, **values: object) -> None` / `api_error(...) -> None`.
- Produces: `GET /health` returning `{"status": "ok"}` without contacting external services.

- [ ] **Step 1: Write failing application-foundation tests**

Add `test_health_returns_ok`, `test_health_does_not_require_external_configuration`, and `test_settings_do_not_expose_secrets_in_repr` with exact assertions for status 200, `{"status": "ok"}`, and redacted secret representations.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `cd backend; python -m pytest tests/test_health.py -v`

Expected: FAIL because `app.main` does not exist.

- [ ] **Step 3: Add the backend package, settings, logging, and application factory**

Use Pydantic settings for `GROQ_API_KEY`, model names, `OLLAMA_BASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `NOMINATIM_USER_AGENT`, and configurable CORS origins. Configure FastAPI lifespan for later shared clients and expose only the dependency-free health route.

- [ ] **Step 4: Add Python dependency and test configuration**

Declare supported versions of FastAPI, Uvicorn, Pydantic Settings, HTTPX, Groq, Supabase, python-multipart, pytest, pytest-asyncio, and respx in `backend/pyproject.toml`; add a backend environment example with no real secrets.

- [ ] **Step 5: Run foundation tests**

Run: `cd backend; python -m pytest tests/test_health.py -v`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add .gitignore backend
git commit -m "feat: add FastAPI application foundation"
```

### Task 2: Typed API models and compatible errors

**Files:**
- Create: `backend/app/models.py`
- Create: `backend/app/errors.py`
- Create: `backend/tests/test_validation.py`
- Modify: `backend/app/main.py`

**Interfaces:**
- Consumes: `create_app() -> FastAPI` from Task 1.
- Produces: Pydantic models `Coordinates`, `Destination`, `RouteStep`, `RouteLandmark`, `RouteRequest`, `UnderstandRequest`, and `NarrateRequest`, using aliases for camelCase wire fields.
- Produces: centralized handlers returning `{"error": str}` for malformed JSON, request validation, and known upstream failures.

- [ ] **Step 1: Write failing compatibility tests**

Add `test_malformed_json_returns_error_shape`, `test_missing_required_field_returns_error_shape`, `test_models_serialize_camel_case`, and `test_non_finite_coordinates_are_rejected`; assert a 4xx status and an error object containing only a human-readable `error` field where appropriate.

- [ ] **Step 2: Run validation tests and verify failure**

Run: `cd backend; python -m pytest tests/test_validation.py -v`

Expected: FAIL because models and compatible handlers do not exist.

- [ ] **Step 3: Implement shared models and exception handling**

Define finite coordinate constraints, supported language normalization, optional fields matching current TypeScript contracts, camelCase serialization, `ApiError(status_code: int, message: str)`, and handlers that keep FastAPI internals out of public error payloads.

- [ ] **Step 4: Run validation and foundation tests**

Run: `cd backend; python -m pytest tests/test_validation.py tests/test_health.py -v`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app backend/tests
git commit -m "feat: add compatible FastAPI models and errors"
```

### Task 3: Speech and language endpoints

**Files:**
- Create: `backend/app/services/llm.py`
- Create: `backend/app/routers/speech.py`
- Create: `backend/app/routers/language.py`
- Create: `backend/tests/test_speech_api.py`
- Create: `backend/tests/test_language_api.py`
- Modify: `backend/app/main.py`

**Interfaces:**
- Consumes: settings, logging, models, and compatible errors from Tasks 1–2.
- Produces: `generate_with_fallback(system: str, prompt: str, *, temperature: float, validator: Callable[[str], bool] | None = None) -> GenerationResult`.
- Produces: `POST /api/transcribe`, `POST /api/understand`, and `POST /api/narrate` with the current payload and response shapes.

- [ ] **Step 1: Write failing speech endpoint tests**

Add tests for a missing audio part, empty/oversized audio rejection, successful Groq transcription with optional language, and an upstream transcription failure returning an error-shaped 502. Assert tests never emit audio bytes or transcript text into captured logs.

- [ ] **Step 2: Run speech tests and verify failure**

Run: `cd backend; python -m pytest tests/test_speech_api.py -v`

Expected: FAIL with routes not found.

- [ ] **Step 3: Implement `POST /api/transcribe`**

Accept multipart `audio` plus optional `language`, enforce a documented upload limit, pass a named in-memory file to Groq Whisper using `GROQ_STT_MODEL`, and return `{ "text": string }` without persistence.

- [ ] **Step 4: Run speech tests**

Run: `cd backend; python -m pytest tests/test_speech_api.py -v`

Expected: PASS.

- [ ] **Step 5: Write failing language and fallback tests**

Add tests for understood navigation intent JSON, unusable Groq output falling back to Ollama, both providers failing with 502, default Kannada narration, and narration restricting route steps to the first five.

- [ ] **Step 6: Run language tests and verify failure**

Run: `cd backend; python -m pytest tests/test_language_api.py -v`

Expected: FAIL with routes/services not found.

- [ ] **Step 7: Implement LLM fallback, understanding, and narration**

Port the existing prompts and intent validation exactly in behavior, strip Ollama `<think>` blocks, identify the responding provider, use explicit HTTP timeouts, and keep supplied route data as the only narration facts.

- [ ] **Step 8: Run Task 3 tests**

Run: `cd backend; python -m pytest tests/test_speech_api.py tests/test_language_api.py -v`

Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add backend/app backend/tests
git commit -m "feat: port speech and language APIs to FastAPI"
```

### Task 4: Destination and routing endpoints

**Files:**
- Create: `backend/app/services/destinations.py`
- Create: `backend/app/services/routing.py`
- Create: `backend/app/routers/navigation.py`
- Create: `backend/tests/test_destination_api.py`
- Create: `backend/tests/test_route_api.py`
- Modify: `backend/app/main.py`

**Interfaces:**
- Consumes: settings, logging, models, and errors from Tasks 1–2.
- Produces: `normalize_destination_query(value: str) -> str`, `search_destinations(query: str, locality: str) -> DestinationSearchResult`, and `calculate_route(request: RouteRequest) -> RouteResult`.
- Produces: `GET /api/destination` and `POST /api/route` with current response fields and attribution text.

- [ ] **Step 1: Write failing destination search tests**

Cover missing/empty queries, command-prefix normalization, relational queries, place preference over landmarks, Supabase-not-configured Nominatim fallback, configured-but-failing Supabase errors, invalid Nominatim responses, and no logging of raw destination text.

- [ ] **Step 2: Run destination tests and verify failure**

Run: `cd backend; python -m pytest tests/test_destination_api.py -v`

Expected: FAIL with route not found.

- [ ] **Step 3: Implement destination service and route**

Port fuzzy RPC calls, landmark references, current result mapping, locality default `Siddapura, Bengaluru`, Nominatim headers/query limits, source labels, explicit timeouts, and current business-over-landmark preference.

- [ ] **Step 4: Run destination tests**

Run: `cd backend; python -m pytest tests/test_destination_api.py -v`

Expected: PASS.

- [ ] **Step 5: Write failing routing tests**

Cover missing and non-finite coordinates without an OSRM call, OSRM failure/invalid response, maneuver instruction mapping, GeoJSON coordinate conversion, landmark enrichment, and the current attribution.

- [ ] **Step 6: Run routing tests and verify failure**

Run: `cd backend; python -m pytest tests/test_route_api.py -v`

Expected: FAIL with route/service not found.

- [ ] **Step 7: Implement routing service and endpoint**

Port OSRM URL construction, 20-second timeout, maneuver instructions, route geometry conversion, along-route distance calculations, Supabase landmark enrichment, and response serialization.

- [ ] **Step 8: Run all backend tests**

Run: `cd backend; python -m pytest -v`

Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add backend/app backend/tests
git commit -m "feat: port destination and routing APIs to FastAPI"
```

### Task 5: Move Next.js frontend and complete repository integration

**Files:**
- Move: `app/` to `frontend/app/`, excluding `app/api/`
- Move: `components/` to `frontend/components/`
- Move: `types/` to `frontend/types/`
- Move: frontend configuration and manifests (`package.json`, lockfile, TypeScript, Tailwind, PostCSS, Next files) into `frontend/`
- Delete: `app/api/`
- Delete: obsolete TypeScript server modules under `lib/`
- Create: `frontend/.env.example`
- Modify: `frontend/next.config.ts`
- Modify: `frontend/package.json`
- Modify: `README.md`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: the complete FastAPI `/api/*` surface from Tasks 3–4.
- Produces: Next.js rewrite `/api/:path* -> ${BACKEND_URL}/api/:path*`, defaulting to `http://127.0.0.1:8000/api/:path*`.
- Produces: independently installable and runnable `frontend/` and `backend/` applications.

- [ ] **Step 1: Add a failing frontend proxy/configuration check**

Add a small Node-based configuration test or build-time assertion proving the rewrite uses server-only `BACKEND_URL`, preserves the wildcard path, and defaults to `http://127.0.0.1:8000`; confirm `NEXT_PUBLIC_API_URL` is absent.

- [ ] **Step 2: Move browser code and frontend build configuration**

Use Git-aware moves, preserve import aliases relative to `frontend/`, retain only browser-safe shared code, and remove `groq-sdk`, `@supabase/supabase-js`, and `zod` if no frontend imports remain.

- [ ] **Step 3: Configure the Next.js rewrite and environment example**

Implement an async `rewrites()` in `frontend/next.config.ts` targeting `${BACKEND_URL}/api/:path*`; document only `BACKEND_URL=http://127.0.0.1:8000` in the frontend environment example.

- [ ] **Step 4: Run the frontend checks**

Run: `cd frontend; npm install; npm run build`

Expected: Next.js production build succeeds with no missing imports and no application route handlers under `frontend/app/api`.

- [ ] **Step 5: Verify multipart and JSON proxy behavior**

Start FastAPI and Next.js locally, then smoke-test `GET /health` directly, a proxied validation response, a proxied JSON endpoint, and multipart `/api/transcribe` reaching FastAPI without Next.js parsing the body. External calls may remain mocked or use deliberately invalid input so no paid service is invoked.

- [ ] **Step 6: Rewrite root documentation**

Document the new tree, Python and Node requirements, separate setup commands, environment ownership, Supabase SQL setup, both development servers, API endpoints, phone/LAN limitations, and existing prototype limitations; remove the tracked merge-conflict markers and repair mojibake in touched documentation.

- [ ] **Step 7: Run final verification**

Run: `cd backend; python -m pytest -v`

Expected: PASS.

Run: `cd frontend; npm run build`

Expected: PASS.

Run: `rg "app/api|NextRequest|NextResponse|groq-sdk|@supabase/supabase-js" frontend`

Expected: no production server implementation matches.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "refactor: separate Next.js frontend and FastAPI backend"
```

