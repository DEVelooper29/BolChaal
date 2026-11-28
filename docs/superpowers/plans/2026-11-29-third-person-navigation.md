# Third-person Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver smooth synchronized route-anchored vehicle motion and a third-person MapLibre chase camera.

**Architecture:** A pure presentation-motion module samples route distance and dampens angles. One imperative controller owns the animation frame and coordinates the Three.js vehicle layer and MapLibre camera without frame-rate React state.

**Tech Stack:** TypeScript, React 19, MapLibre GL JS 6.20, Three.js 0.187, Vitest

**Spec:** `docs/superpowers/specs/2026-11-29-third-person-navigation-design.md`

## Global Constraints

No backend or navigation-engine ownership changes; no Playwright; no per-frame React renders, duplicate simulators, competing animation loops, or unnecessary dependencies.

## Review Focus

- Long frames must clamp visual progress without overshooting.
- Duplicate points and zero-length route segments must not produce invalid poses.
- Sharp/U-turn headings must follow the shortest angle without rotating before the vertex.
- Manual pointer/wheel interaction must suspend camera writes until explicit recenter.
- Pause, arrival, hidden documents, reduced motion, and unmount must stop or minimize animation work.

---

### Task 1: Presentation motion math

**Files:** Create `frontend/lib/navigation/presentation.ts`; test `frontend/tests/navigation-presentation.test.ts`.

**Interfaces:** Produce route pose sampling, angle interpolation, exponential damping, and presentation-distance advancement.

- [ ] Write failing tests for straight/curved/sharp/U-turn routes, wraparound, frame-rate independence, and overshoot.
- [ ] Run the focused tests and confirm expected failures.
- [ ] Implement the minimal pure functions.
- [ ] Run focused tests to green.

### Task 2: Coordinated vehicle and chase camera controller

**Files:** Create `frontend/lib/map/navigationPresentation.ts`; modify `frontend/components/map/VehicleLayer.tsx`, `frontend/components/MapView.tsx`; test `frontend/tests/navigation-presentation-controller.test.ts` and relevant vehicle tests.

**Interfaces:** Consume authoritative navigation snapshots and update vehicle/camera from one animation lifecycle; expose explore/recenter and diagnostics subscriptions.

- [ ] Write failing controller tests for defaults, transition, camera offset, pause/resume, reduced motion, exploration/recenter, and cleanup.
- [ ] Run focused tests and confirm expected failures.
- [ ] Implement controller and imperative vehicle-layer pose bridge.
- [ ] Integrate MapView without per-frame React updates.
- [ ] Run focused tests to green.

### Task 3: Development tuning and verification

**Files:** Modify `frontend/components/map/VehicleTuningControls.tsx`, `frontend/components/MapView.tsx`, README; test `frontend/tests/vehicle-controls.test.tsx`.

**Interfaces:** Expose pitch, zoom, offset, scale, lookaheads, smoothing, transition duration, diagnostics, and reset defaults in development only.

- [ ] Write failing controls tests.
- [ ] Implement tuning and low-frequency diagnostics.
- [ ] Run all tests, typecheck, configured lint if present, and production build.
- [ ] Review the scoped diff against the spec and record limitations.
