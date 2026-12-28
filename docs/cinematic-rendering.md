# Cinematic rendering

The language, landmark and arrival dialogs now have an illustrative Three.js landscape. The live navigation map remains geographic and continues to use its existing MapLibre/Three.js shared context. The route receives a restrained glow driven by the same authoritative GeoJSON source.

- Procedural landmark and road geometry with deterministic vegetation and buildings.
- MeshStandardMaterial PBR surfaces, roughness and metalness.
- Instanced trees, buildings, windows and streetlights.
- Directional-light shadow maps, updated only for the static scene.
- Animated GLSL water, confined to the illustrative lake.
- HDR emissive lamps and route, ambient point particles.
- UnrealBloomPass, color grading shader and ACES tone mapping.

The decorative canvas is lazy-loaded and independent of the map. It caps DPR at 1.5 and animated rendering at 24 FPS, skips rendering when the tab is hidden, renders a static frame for reduced motion, and restores the original SVG when WebGL is unavailable or lost. Resources and animation frames are disposed on unmount.

## Verification
From frontend: npm ci, npm run typecheck, npm test, npm run build. Open each of the three dialogs on desktop and mobile, verify the fallback with WebGL disabled and reduced-motion mode, and simulate a route to ensure the underlying map and navigation are unaffected. The lake and buildings in the artwork are illustrative, not real geographic data.

## Live navigation

During navigation, a MapLibre custom layer adds procedurally triangulated meshes for actual rendered water polygons (including holes), an animated water shader and instanced PBR landmark rings. It is inserted below road and label layers and caps water geometry and landmark instances. No geographic features are fabricated. Existing map building extrusions use a height-aware color palette. The avatar renderer uses a directional shadow map and a transparent shadow receiver. A separate pointer-transparent canvas provides selective bloom (blurred emissive masks) and particles for the next landmark and destination; it does not apply a full-frame bloom pass to roads or labels. Reduced motion disables animated water and particles; original navigation UI remains in place. Water effects depend on visible water polygons and tile coverage.

Additional QA: check the live map while driving, cycling, walking, pausing and arriving; verify water boundaries and bridges at multiple zooms, avatar shadows, landmark caps, style reload, reduced motion, and mobile frame rate. The separate live effects are not yet browser-tested.

Live geographic mesh refresh is throttled to 750 ms and driven by meaningful camera displacement/zoom or water-source tile updates. Native terrain palette adjustments are applied only during navigation, then restored; road styling and text remain unchanged.
