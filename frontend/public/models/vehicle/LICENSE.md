# Low-poly City - Car

- Source: Innerscene 3D Parts Library
- Source page: https://www.innerscene.com/tools/library/3d-parts/low-poly-city-car-6f062e21
- Download: https://www.innerscene.com/api/library/low-poly-city-car-6f062e21/download
- Retrieved: 2026-11-28
- File: `low-poly-city-car.glb`
- Size: 46,628 bytes
- SHA-256: `D1D5A87F894908D7EE0D490100BAE80F57E938DA3F370E05A18DAD76C1887C0A`
- Dimensions: approximately 4.09 m long × 2.024 m wide × 1.37 m high
- License: [Creative Commons CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)

Innerscene identifies this as an original, unbranded model released into the public domain under CC0. It may be used, modified, and redistributed for commercial or non-commercial purposes without attribution.

## Coordinate inspection

The GLB is Y-up. Its untransformed bounds are X `[-2.045, 2.045]`, Y `[0, 1.37]`, and Z `[-1.012, 1.012]`, so the vehicle length runs along X and its ground plane is already Y = 0. Mesh metadata places `Front_headlight_*` at negative X and `Rear_lamp_*` at positive X. The map layer applies a −90° X-axis ground-plane conversion (paired with MapLibre's negative-Y Mercator scale) and a +90° heading correction; the development control can refine the latter.
