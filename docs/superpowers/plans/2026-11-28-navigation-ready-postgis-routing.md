# Navigation-Ready PostGIS Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand `/api/route` into a navigation-ready contract backed exclusively by the PostGIS `landmarks` RPC while preserving destination search and narration compatibility.

**Architecture:** Keep OSRM parsing and geometry calculations in `routing.py`; isolate privileged, paginated Supabase RPC access in a new `landmarks.py` service executed off the event loop. Use separate response and narration-input models so the richer route contract does not break existing `/api/narrate` callers.

**Tech Stack:** Python 3.11, FastAPI, Pydantic v2, Supabase Python v2, PostGIS/PostgreSQL, pytest, Next.js/TypeScript.

**Spec:** User-provided “Phase 1 — Navigation-Ready Backend and PostGIS Landmark Integration” requirements in this task.

## Global Constraints

- Do not modify speech recognition, intent extraction, narration prompts, or LLM providers.
- Do not query Overpass at runtime or modify/delete `backend/scripts/`.
- Do not execute remote migrations or expose privileged Supabase credentials.
- Preserve destination search through `places`; route landmarks must use only `get_route_landmarks`.
- Preserve existing response fields and narration payload compatibility.

## Review Focus

- Supabase/PostgREST response objects may omit legacy `.error`; tests must cover current response shapes.
- OSRM may omit optional maneuver fields and include zero-distance arrivals; tests must preserve ordered steps safely.
- Geometry may contain duplicate points or be zero-length; tests must keep cumulative arrays aligned and finite.
- RPC pages may overlap or hit the configured cap; tests must deduplicate, order, and signal truncation.
- Landmark RPC failure/unavailability must retain a successful OSRM route with an explicit status.

---

### Task 1: Navigation API models and geometry parsing

**Files:**
- Modify: `backend/app/models.py`
- Modify: `backend/app/services/routing.py`
- Test: `backend/tests/test_route_api.py`

**Interfaces:**
- Produces: expanded `RouteResult`, `RouteStep`, `RouteLandmark`; cumulative geometry helpers; OSRM route parsing.

- [ ] Add failing tests for maneuver metadata, departure/arrival preservation, cumulative geometry, snapped endpoints, duplicate coordinates, and zero-length routes.
- [ ] Run focused tests and confirm failures describe missing contract fields.
- [ ] Implement minimal typed models and parsing/calculation helpers.
- [ ] Run focused tests until green.

### Task 2: Privileged PostGIS landmark service

**Files:**
- Create: `backend/app/services/landmarks.py`
- Modify: `backend/app/services/routing.py`
- Modify: `backend/app/routers/navigation.py`
- Test: `backend/tests/test_route_api.py`

**Interfaces:**
- Consumes: OSRM GeoJSON LineString and cumulative route distances.
- Produces: `fetch_route_landmarks(...) -> LandmarkResult` with landmarks plus `available`, `unavailable`, or `truncated` status.

- [ ] Add failing tests for RPC payload coordinate order, corridor configuration, pagination, stable IDs, deduplication, travel order, empty results, failure fallback, unavailable client, and absence of `places` routing queries.
- [ ] Run focused tests and confirm expected failures.
- [ ] Implement worker-thread RPC execution, bounded range pagination, projection, deduplication, and status handling.
- [ ] Run focused tests until green.

### Task 3: Settings and client separation

**Files:**
- Modify: `backend/app/settings.py`
- Modify: `backend/app/main.py`
- Modify: `backend/.env.example`
- Test: `backend/tests/test_route_api.py`

**Interfaces:**
- Produces: validated landmark/OSRM settings and separate restricted and privileged Supabase clients.

- [ ] Add failing configuration/client-wiring tests where practical.
- [ ] Implement secret-key precedence, legacy fallback, numeric validation, configurable OSRM URL, and dedicated app state.
- [ ] Run backend tests until green.

### Task 4: Reproducible non-destructive database migration

**Files:**
- Create: `supabase/migrations/202611280001_navigation_landmarks.sql`
- Modify: `supabase-single-places-migration.sql`
- Modify: `.gitignore`

**Interfaces:**
- Produces: compatible `landmarks` schema, generated geography, GiST index, RLS, service-role RPC permissions, and deterministic ordering.

- [ ] Add the idempotent SQL migration without executing it remotely.
- [ ] Mark the destructive legacy migration deprecated with a fail-fast guard.
- [ ] Ignore `backend/scripts/` and generated landmark JSON artifacts.

### Task 5: Frontend contracts and documentation

**Files:**
- Modify: `frontend/types/index.ts`
- Modify: `frontend/app/page.tsx`
- Modify: `README.md`

**Interfaces:**
- Produces: centralized frontend route types and setup/architecture/migration documentation.

- [ ] Centralize `RouteResult` and expand route types without UI redesign.
- [ ] Document authoritative landmark flow, environment, migration, test request, contract, and limitations.
- [ ] Verify no ingestion scripts, generated data, credentials, or unrelated files enter the intended diff.

### Task 6: Full verification

**Files:**
- Test: all backend and frontend files.

- [ ] Run `backend/.venv/Scripts/python.exe -m pytest -v` and require zero failures.
- [ ] Run `npm test` in `frontend` and require zero failures.
- [ ] Run `npm run build` in `frontend` and require exit code 0.
- [ ] Inspect `git diff --check`, `git status --short`, and the final diff for scope and credential safety.
