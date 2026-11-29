import { describe, expect, it } from 'vitest';
import { createVehicleTransform, DEFAULT_VEHICLE_TUNING } from '@/lib/map/vehicleTransform';

describe('vehicle Mercator transform', () => {
  it('projects longitude before latitude and converts altitude', () => {
    const result = createVehicleTransform(
      { longitude: 0, latitude: 0 },
      0,
      { ...DEFAULT_VEHICLE_TUNING, altitudeMeters: 10 },
    );

    expect(result.mercator.x).toBeCloseTo(0.5, 10);
    expect(result.mercator.y).toBeCloseTo(0.5, 10);
    expect(result.mercator.z).toBeGreaterThan(0);
  });

  it('uses the latitude-dependent Mercator size of one real-world meter', () => {
    const equator = createVehicleTransform({ longitude: 0, latitude: 0 }, 0, DEFAULT_VEHICLE_TUNING);
    const latitude60 = createVehicleTransform({ longitude: 0, latitude: 60 }, 0, DEFAULT_VEHICLE_TUNING);

    expect(equator.meterScale).toBeCloseTo(2.4981121214570498e-8, 12);
    expect(latitude60.meterScale / equator.meterScale).toBeCloseTo(2, 5);
    expect(DEFAULT_VEHICLE_TUNING.modelScale).toBe(2.5);
    expect(equator.modelScale / equator.meterScale).toBeCloseTo(2.5, 10);
  });

  it('defaults a missing heading to north and composes the asset yaw correction', () => {
    const missing = createVehicleTransform({ longitude: 77.61, latitude: 12.93 }, null, DEFAULT_VEHICLE_TUNING);
    const southEast = createVehicleTransform(
      { longitude: 77.61, latitude: 12.93 },
      135,
      { ...DEFAULT_VEHICLE_TUNING, yawDegrees: 45, modelScale: 1.5 },
    );

    expect(missing.rotationZRadians).toBeCloseTo(Math.PI / 2, 10);
    expect(missing.rotationXRadians).toBeCloseTo(-Math.PI / 2, 10);
    expect(southEast.rotationZRadians).toBeCloseTo(Math.PI, 10);
    expect(southEast.modelScale).toBeCloseTo(southEast.meterScale * 1.5, 15);
  });
});
