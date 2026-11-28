# Stationary 3D Vehicle Design

## Intent

Render a visually recognizable vehicle at BolChaal's existing current-location coordinate so the MapLibre map can be evaluated as the foundation for a later third-person navigation experience. This phase ends with a stationary, geographically anchored vehicle; it does not add vehicle motion logic or automatic camera following.

## Goals

- Render a local GLB vehicle inside MapLibre's own WebGL canvas through a reusable Three.js custom layer.
- Reuse the existing `currentLocation` and heading without changing navigation, route, landmark, or GPS-simulation calculations.
- Keep the vehicle anchored under pan, zoom, pitch, and bearing changes.
- Add OpenFreeMap building extrusions and development-only scale, rotation, pitch, and zoom controls.
- Recover safely: show a procedural Three.js car only while the GLB loads, then switch to the existing 2D marker if the GLB or custom layer fails.
- Dispose model, material, texture, renderer, and event resources when the layer is removed, the style changes, or the React component unmounts.

## Non-goals

- No new movement system, interpolation, steering, wheel animation, or chase camera.
- No changes to backend APIs, Supabase, AI, ingestion, route geometry, landmark selection, or simulation state.
- No redesign of the surrounding UI.

## Constraints

- Use MapLibre GL JS 6.20's `CustomLayerInterface` with `renderingMode: '3d'`; do not overlay a second canvas.
- Construct `THREE.WebGLRenderer` with MapLibre's canvas and supplied WebGL2 context, disable automatic clearing, and reset Three.js state around each render.
- Convert `{ longitude, latitude }` through `MercatorCoordinate.fromLngLat`, then scale model meters with `meterInMercatorCoordinateUnits()`.
- Use the custom render input's `defaultProjectionData.mainMatrix` for the Mercator projection supported by this application.
- Configure antialiasing on the MapLibre canvas because the renderer shares that context.
- Development controls must be absent from production builds.

## Approach

### Selected: local CC0 GLB with layered fallbacks

Use Innerscene's **Low-poly City - Car**, a 45 KB GLB modeled in meters at approximately 4.09 × 2.02 × 1.37 m. Innerscene identifies the original unbranded model as public-domain CC0. Store it at `frontend/public/models/vehicle/low-poly-city-car.glb` and document its source, download URL, dimensions, checksum, and CC0 license in an adjacent `LICENSE.md`.

`VehicleCustomLayer` owns a Three.js scene, orthographic camera, shared-context renderer, lighting, a procedural loading placeholder, and the loaded GLB. The procedural model is visible only during loading. A React adapter adds/removes and updates the layer from `currentLocation`; it reports GLB or initialization failure so `UserLocationMarker` replaces the 3D layer at the same coordinate.

### Alternative considered: procedural-only vehicle

This avoids asset loading and licensing entirely, but gives a less distinctive rear profile and weaker evidence that the GLB/model pipeline needed for future vehicles works.

### Alternative considered: separate overlay canvas

Rejected because it violates the architecture constraint and would make exact camera/depth synchronization and building occlusion harder.

## Component Design

- `lib/map/vehicleTransform.ts`: pure Mercator/model-transform calculations and tuning defaults. It is unit tested independently of WebGL.
- `components/map/VehicleCustomLayer.ts`: MapLibre custom-layer class. It creates and disposes Three.js resources, loads/replaces the placeholder, updates geographic position/heading/tuning, and requests repaints only when asynchronous model state changes.
- `components/map/VehicleLayer.tsx`: React lifecycle adapter for adding the layer after style readiness, restoring it after `style.load`, sending prop changes, exposing a development status (`loading`, `ready`, or `fallback`) for diagnostics, and selecting the 2D fallback on GLB or initialization errors.
- `components/map/MapBuildings.tsx`: idempotently inserts a building `fill-extrusion` layer below labels using the OpenFreeMap vector source already present in the style, and restores it after style changes.
- `components/map/VehicleTuningControls.tsx`: development-only sliders for model scale, yaw correction, map pitch, and zoom. Values stay local to map presentation and never enter navigation state.
- `components/MapView.tsx`: enables antialiasing, hosts the modular building/vehicle adapters, and conditionally keeps the existing marker as fallback.

## Rendering and Orientation

At every render, compose MapLibre's Mercator projection matrix with translation to the current `MercatorCoordinate`, a ground-plane axis correction, heading plus a tunable yaw correction, and a uniform meters-to-Mercator scale. The GLB's bounding box is normalized once in meters: center X/Y, translate minimum Z to zero, and record the inspected asset's forward-axis correction. Ambient/hemisphere and directional lights provide a readable silhouette from overhead and pitched views. Insert the vehicle immediately after the building extrusion and before the first text/symbol layer so it shares building depth while labels remain readable.

## Error Handling and Cleanup

- A GLB failure is fatal for the 3D presentation only: remove the procedural vehicle/custom layer, log one development warning, and render `UserLocationMarker` at the same coordinate.
- A custom-layer/renderer failure follows the same 2D fallback path after disposing partial resources.
- Load the GLB with an abortable fetch followed by `GLTFLoader.parse`; ignore and dispose any result belonging to a removed or superseded layer generation.
- On removal, abort/ignore pending load completion, traverse meshes to dispose geometry, materials, and textures, call `renderer.dispose()` without `forceContextLoss()` because MapLibre owns the shared context, and unregister style listeners.
- On `style.load`, discard stale custom-layer references, rebuild resources against the current shared context, and reuse the latest location and tuning values.
- Layer/source additions are guarded by `getLayer`/`getSource` to tolerate React remounts and style reloads.

## Verification

- Unit tests prove coordinate ordering, Mercator scale/orientation composition, layer update behavior, fallback selection, and cleanup.
- Existing frontend tests prove route, landmark, navigation, and map-loading behavior remains intact.
- Playwright enters simulated navigation, waits for development status `ready`, verifies the real app at overhead, pitched, and rotated views, and captures screenshots; pixel/DOM probes confirm the vehicle remains at the current-location screen coordinate after camera changes.
- Run type checking, the full test suite, and a production build. The frontend currently has no lint script, so report linting as not configured unless one is deliberately added.
- Keep development controls clear of the existing simulation and landmark-diagnostics panels, including at mobile widths.

## References

- MapLibre 6.20 `CustomLayerInterface`: https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/
- MapLibre `MercatorCoordinate`: https://maplibre.org/maplibre-gl-js/docs/API/classes/MercatorCoordinate/
- MapLibre/OpenFreeMap 3D buildings example: https://maplibre.org/maplibre-gl-js/docs/examples/display-buildings-in-3d/
- Three.js `WebGLRenderer`: https://threejs.org/docs/pages/WebGLRenderer.html
- Vehicle asset page and license statement: https://www.innerscene.com/tools/library/3d-parts/low-poly-city-car-6f062e21
