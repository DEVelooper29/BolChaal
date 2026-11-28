# Stationary 3D Vehicle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render a locally stored GLB vehicle at BolChaal's existing current location through a shared-context MapLibre/Three.js custom layer.

**Architecture:** A pure transform module converts the existing navigation coordinate and heading into MapLibre Mercator/model transforms. A reusable custom layer owns Three.js resources and a React adapter owns MapLibre style lifecycle and 2D fallback selection; separate adapters add buildings and development-only tuning controls.

**Tech Stack:** Next.js 15, React 19, TypeScript 5.9, MapLibre GL JS 6.20, Three.js, Vitest, Playwright

**Spec:** `docs/superpowers/specs/2026-11-28-stationary-3d-vehicle-design.md`

## Global Constraints

- Do not create a separate Three.js canvas or alter navigation, simulation, route, landmark, backend, Supabase, AI, or ingestion logic.
- Render only when the existing `currentLocation` exists; stationary vehicle presentation is the end of this phase.
- Use MapLibre's supplied WebGL context and Mercator projection; MapLibre retains ownership of the context.
- Store the vehicle and verification artifacts on `D:` and document asset provenance and CC0 licensing.
- Development tuning controls must not ship in production.

## Review Focus

- A style reload must rebuild the custom layer against the current context while preserving the latest location and tuning; Task 4 tests restoration after `style.load`.
- A late GLB result after removal must be ignored and disposed; Task 3 tests abort/generation cleanup.
- A GLB or renderer failure must show exactly one 2D current-location marker; Task 4 tests fallback selection.
- Missing building height fields must still produce valid ground-up extrusions; Task 5 tests expression defaults and idempotent insertion.
- Development controls at a narrow viewport must not cover navigation controls; Task 6 and Playwright verification cover the mobile layout.

---

### Task 1: Dependency and Licensed Vehicle Asset

**Files:**
- Modify: `frontend/package.json`
- Modify: `frontend/package-lock.json`
- Create: `frontend/public/models/vehicle/low-poly-city-car.glb`
- Create: `frontend/public/models/vehicle/LICENSE.md`

**Interfaces:**
- Produces: `three` and its TypeScript declarations, plus public URL `/models/vehicle/low-poly-city-car.glb`.

- [ ] Install `three` and the matching `@types/three` package from `frontend`.
- [ ] Download the 45 KB Innerscene CC0 GLB from its documented download endpoint directly to the local asset path.
- [ ] Record source page, direct download URL, CC0-1.0 terms, dimensions, retrieval date, byte size, and SHA-256 in `LICENSE.md`.
- [ ] Inspect the GLB metadata/bounds to determine its native up/forward axes and record the yaw correction used by Task 2.
- [ ] Verify `npm ls three @types/three` exits 0 and the recorded checksum matches `Get-FileHash`.

### Task 2: Mercator Vehicle Transform

**Files:**
- Create: `frontend/lib/map/vehicleTransform.ts`
- Create: `frontend/tests/vehicle-transform.test.ts`

**Interfaces:**
- Consumes: `Coordinates`, `maplibregl.MercatorCoordinate`.
- Produces: `VehicleTuning`, `DEFAULT_VEHICLE_TUNING`, and `createVehicleTransform(location, heading, tuning)` returning Mercator translation, meter scale, and rotation values.

- [ ] Write failing tests asserting longitude/latitude order, altitude conversion, latitude-dependent meter scale, normalized missing heading, and composition of heading with the inspected asset yaw correction.
- [ ] Run `npm test -- --run tests/vehicle-transform.test.ts` and confirm failure because the module does not exist.
- [ ] Implement the pure transform API with `MercatorCoordinate.fromLngLat([longitude, latitude], altitude)` and `meterInMercatorCoordinateUnits()`.
- [ ] Re-run the focused test and confirm all assertions pass.

### Task 3: Shared-context Three.js Custom Layer

**Files:**
- Create: `frontend/components/map/VehicleCustomLayer.ts`
- Create: `frontend/lib/map/disposeThree.ts`
- Create: `frontend/tests/vehicle-custom-layer.test.ts`

**Interfaces:**
- Consumes: `createVehicleTransform`, model URL, WebGL2 context, latest location/heading/tuning.
- Produces: `VehicleCustomLayer implements CustomLayerInterface`, `update(...)`, `getStatus()`, and `disposeObject3D(...)`; status is `loading | ready | fallback`.

- [ ] Write failing tests for `renderingMode: '3d'`, shared canvas/context renderer options, `autoClear = false`, render matrix updates, repaint after successful load, GLB-failure notification, and disposal/late-load suppression.
- [ ] Run the focused test and confirm it fails because the custom layer is absent.
- [ ] Implement resource disposal that traverses meshes and disposes geometries, all material variants, and referenced textures.
- [ ] Implement the custom layer with an orthographic camera, procedural loading car, hemisphere/ambient plus directional lights, abortable fetch + `GLTFLoader.parse`, model bounding-box centering/grounding, and shared renderer state reset.
- [ ] On `render`, compose the supplied `defaultProjectionData.mainMatrix` with translation, axis correction, heading/yaw, and signed meter scaling; render without clearing MapLibre buffers.
- [ ] On model failure call the adapter failure callback; on removal abort loading, dispose scene resources and renderer without calling `forceContextLoss()`.
- [ ] Re-run the focused test and confirm all assertions pass.

### Task 4: React Vehicle Lifecycle and 2D Fallback

**Files:**
- Create: `frontend/components/map/VehicleLayer.tsx`
- Modify: `frontend/components/map/MapMarkers.tsx`
- Modify: `frontend/components/MapView.tsx`
- Modify: `frontend/tests/map-loading.test.tsx`
- Create: `frontend/tests/vehicle-layer.test.tsx`

**Interfaces:**
- Consumes: `VehicleCustomLayer`, existing `LocationUpdate`, `ready`, map, tuning.
- Produces: `VehicleLayer` with `onStatusChange`; `MapView` conditionally renders the existing `UserLocationMarker` only for fallback.

- [ ] Write failing tests that no vehicle is added without a location, the vehicle is inserted before the first symbol layer, prop updates reuse navigation state, style reload recreates it, unmount removes it, and model/renderer failure displays one 2D marker.
- [ ] Run focused tests and confirm they fail for missing integration.
- [ ] Implement the React adapter with current-value refs and a `style.load` listener; insert after the building layer but before the first label, and fully replace stale instances on style reload.
- [ ] Add `canvasContextAttributes: { antialias: true }` to MapLibre construction and replace unconditional `UserLocationMarker` rendering with status-driven fallback.
- [ ] Re-run focused tests and confirm they pass.

### Task 5: OpenFreeMap Building Extrusions

**Files:**
- Create: `frontend/components/map/MapBuildings.tsx`
- Create: `frontend/tests/map-buildings.test.ts`
- Modify: `frontend/components/MapView.tsx`

**Interfaces:**
- Consumes: loaded MapLibre style and its existing vector building source.
- Produces: idempotent `ensureBuildingExtrusions(map)` and React lifecycle adapter using layer id `bolchaal-3d-buildings`.

- [ ] Write failing tests for discovering the style's existing building source, insertion before labels, height/base defaults, and repeated/style-reload calls.
- [ ] Run the focused test and confirm failure because the module is absent.
- [ ] Implement a `fill-extrusion` layer using OpenFreeMap `render_height`/`render_min_height`, `coalesce` defaults, min zoom 14, and subtle neutral styling.
- [ ] Mount the adapter from `MapView` and ensure the vehicle is ordered immediately after it.
- [ ] Re-run focused tests and confirm they pass.

### Task 6: Development Tuning Controls

**Files:**
- Create: `frontend/components/map/VehicleTuningControls.tsx`
- Modify: `frontend/components/MapView.tsx`
- Modify: `frontend/app/globals.css`
- Create: `frontend/tests/vehicle-controls.test.tsx`

**Interfaces:**
- Consumes: `VehicleTuning`, current map pitch/zoom and callbacks.
- Produces: development-only controls for scale, yaw, pitch, and zoom plus an observable vehicle status.

- [ ] Write failing tests for range updates, map pitch/zoom callback values, visible status, and complete absence when `NODE_ENV` is production.
- [ ] Run the focused test and confirm failure because controls are absent.
- [ ] Implement compact responsive controls positioned away from simulation and diagnostics panels; update only presentation state/map camera.
- [ ] Re-run focused tests and confirm they pass.

### Task 7: Automated and Visual Verification

**Files:**
- Create: `frontend/.codex-runtime/verify_vehicle.py`
- Create: `frontend/.codex-runtime/screenshots/vehicle-overhead.png`
- Create: `frontend/.codex-runtime/screenshots/vehicle-pitched.png`
- Create: `frontend/.codex-runtime/screenshots/vehicle-rotated.png`
- Modify: `README.md`

**Interfaces:**
- Consumes: running backend and frontend, simulation route workflow, development vehicle status.
- Produces: repeatable Playwright verification and screenshots on D:.

- [ ] Update README with the shared-context architecture, asset/license path, development controls, fallback behavior, and stationary-only limitation.
- [ ] Run the full frontend suite with `npm test`; require zero failures.
- [ ] Run `npm run typecheck`; require exit 0.
- [ ] Check for a lint script with `npm pkg get scripts.lint`; if absent, record lint as not configured rather than inventing a new toolchain.
- [ ] Run `npm run build`; require exit 0.
- [ ] Run `python C:/Users/ishaan/.codex/skills/webapp-testing/scripts/with_server.py --help` before using the helper.
- [ ] Create and run a headless Playwright script that loads a simulated route, starts navigation without starting movement, waits for `ready`, compares the projected current-location screen coordinate before/after overhead, pitch, and bearing changes, captures three screenshots, and records browser console/page errors.
- [ ] Inspect screenshots to confirm the GLB rear/profile is visible, grounded, lit, and not hidden by controls or labels at desktop and mobile sizes.
- [ ] Review `git diff --check`, `git status --short`, and the approved design requirement-by-requirement; report unrelated pre-existing files separately.
