import type { Coordinates } from '@/types';

export type LngLatTuple = [longitude: number, latitude: number];

export function toLngLat(point: Coordinates): LngLatTuple {
  return [point.longitude, point.latitude];
}

export function lineString(points: Coordinates[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: points.map(toLngLat) },
  };
}

export function accuracyCircle(center: Coordinates, radiusMeters: number, steps = 48) {
  const latitudeRadians = center.latitude * Math.PI / 180;
  const latitudeDegrees = radiusMeters / 111_320;
  const longitudeDegrees = radiusMeters / (111_320 * Math.max(0.01, Math.cos(latitudeRadians)));
  const ring = Array.from({ length: steps + 1 }, (_, index) => {
    const angle = index / steps * Math.PI * 2;
    return [
      center.longitude + Math.cos(angle) * longitudeDegrees,
      center.latitude + Math.sin(angle) * latitudeDegrees,
    ] as LngLatTuple;
  });
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'Polygon' as const, coordinates: [ring] },
  };
}
