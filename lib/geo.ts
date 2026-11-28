import type { Coordinates } from '@/types';

const R = 6371000;
export function haversine(a: Coordinates, b: Coordinates) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Approximate local projection is adequate for ranking nearby landmarks in a small prototype area.
export function distanceToSegmentMeters(p: Coordinates, a: Coordinates, b: Coordinates) {
  const latScale = 111320;
  const lonScale = 111320 * Math.cos((p.latitude * Math.PI) / 180);
  const px = (p.longitude - a.longitude) * lonScale;
  const py = (p.latitude - a.latitude) * latScale;
  const bx = (b.longitude - a.longitude) * lonScale;
  const by = (b.latitude - a.latitude) * latScale;
  const denom = bx * bx + by * by;
  const t = denom === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / denom));
  const dx = px - t * bx, dy = py - t * by;
  return { distance: Math.sqrt(dx * dx + dy * dy), fraction: t };
}

export function pointAlongRoute(route: Coordinates[], point: Coordinates) {
  let bestDistance = Infinity;
  let along = 0;
  let accumulated = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i], b = route[i + 1];
    const segmentLength = haversine(a, b);
    const result = distanceToSegmentMeters(point, a, b);
    if (result.distance < bestDistance) {
      bestDistance = result.distance;
      along = accumulated + segmentLength * result.fraction;
    }
    accumulated += segmentLength;
  }
  return { distanceFromRoute: bestDistance, distanceAlongRoute: along };
}
