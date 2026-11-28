# Third-person navigation design

## Intent

Turn the existing route simulation and MapLibre vehicle into one synchronized racing-game-style presentation while preserving the navigation engine, controls, landmarks, and backend contracts.

## Approach

Use a single imperative `NavigationPresentationController` driven by `requestAnimationFrame`. The controller receives authoritative navigation snapshots, estimates only the in-between presentation distance, samples the existing route by distance, and publishes the same pose to the Three.js vehicle and MapLibre chase camera. This was selected over React-frame state and separate vehicle/camera loops because it avoids per-frame React rendering, duplicate simulation, and drift.

Vehicle position always lies on route geometry. Heading uses the active segment tangent and shortest-angle damping after the vehicle reaches a vertex; camera bearing may look ahead independently to reveal turns. The camera uses MapLibre `jumpTo` from the one controller, with route lookahead, padding-derived vertical offset, constrained pitch/zoom, an overhead-to-chase transition, manual-interaction suspension, and smooth recentering. Reduced motion makes transitions immediate and minimizes damping.

## Boundaries

- The existing provider and reducer remain authoritative for progress, controls, arrival, landmarks, and route completion.
- No backend, API, database, ingestion, or landmark logic changes.
- No new rendering canvas, model reload, dependency, perspective selector, or idle animation loop.
- The controller stops on pause/arrival/unmount and removes listeners/frames cleanly.
- Development-only controls expose camera/vehicle tuning and imperative diagnostics without React updates every frame.

## Defaults

Pitch 70°, zoom 18.5, camera lookahead 35 m, vehicle at 73% of usable viewport height, with bounded exponential smoothing and a cinematic initial transition. Mobile dimensions 390×844 and 360×800 are first-class through responsive padding and safe clamping.

## Validation

Pure and component tests cover elapsed-distance interpolation, curves, sharp turns, U-turns, 359°/1° heading wrap, pause/resume/reset/arrival, camera transition, manual exploration/recenter, reduced motion, cleanup, and tuning defaults. No browser automation.
