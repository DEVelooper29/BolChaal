import { MercatorCoordinate } from 'maplibre-gl';
import type { Coordinates } from '@/types';

export type VehicleTuning = {
  modelScale: number;
  yawDegrees: number;
  altitudeMeters: number;
};

export const DEFAULT_VEHICLE_TUNING: VehicleTuning = {
  modelScale: 2.5,
  yawDegrees: 90,
  altitudeMeters: 0,
};

export function createVehicleTransform(
  location: Coordinates,
  headingDegrees: number | null | undefined,
  tuning: VehicleTuning,
) {
  const mercator = MercatorCoordinate.fromLngLat(
    [location.longitude, location.latitude],
    tuning.altitudeMeters,
  );
  const meterScale = mercator.meterInMercatorCoordinateUnits();

  return {
    mercator,
    meterScale,
    modelScale: meterScale * tuning.modelScale,
    rotationXRadians: -Math.PI / 2,
    rotationZRadians: ((headingDegrees ?? 0) + tuning.yawDegrees) * Math.PI / 180,
  };
}
