import type { Coordinates } from '@/types';

const EARTH_RADIUS_METERS = 6_371_000;
const radians = (degrees: number) => degrees * Math.PI / 180;
const degrees = (value: number) => value * 180 / Math.PI;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function haversineDistance(a: Coordinates, b: Coordinates): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function initialBearing(a: Coordinates, b: Coordinates): number {
  if (a.latitude === b.latitude && a.longitude === b.longitude) return 0;
  const lat1 = radians(a.latitude); const lat2 = radians(b.latitude); const dLon = radians(b.longitude - a.longitude);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (degrees(Math.atan2(y, x)) + 360) % 360;
}

export function interpolateCoordinate(a: Coordinates, b: Coordinates, fraction: number): Coordinates {
  const t = clamp(fraction, 0, 1);
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
}

export function cumulativeRouteDistances(route: Coordinates[]): number[] {
  if (!route.length) return [];
  const result = [0];
  for (let index = 1; index < route.length; index += 1) result.push(result[index - 1] + haversineDistance(route[index - 1], route[index]));
  return result;
}

export type LocatedRoutePoint = { coordinate: Coordinates; segmentIndex: number; fraction: number; distance: number; heading: number };

export function locatePointAlongRoute(route: Coordinates[], cumulative: number[], requestedDistance: number): LocatedRoutePoint {
  if (!route.length) throw new Error('Route geometry is empty.');
  if (route.length === 1 || cumulative.length < 2 || (cumulative.at(-1) ?? 0) <= 0) return { coordinate: route[0], segmentIndex: 0, fraction: 0, distance: 0, heading: 0 };
  const total = cumulative.at(-1)!; const distance = clamp(requestedDistance, 0, total);
  let low = 1; let high = cumulative.length - 1;
  while (low < high) { const middle = (low + high) >>> 1; if (cumulative[middle] < distance) low = middle + 1; else high = middle; }
  let endIndex = low;
  while (endIndex < cumulative.length - 1 && cumulative[endIndex] === cumulative[endIndex - 1]) endIndex += 1;
  let startIndex = Math.max(0, endIndex - 1);
  while (startIndex > 0 && cumulative[endIndex] === cumulative[startIndex]) startIndex -= 1;
  const length = cumulative[endIndex] - cumulative[startIndex];
  const fraction = length > 0 ? (distance - cumulative[startIndex]) / length : 0;
  return { coordinate: interpolateCoordinate(route[startIndex], route[endIndex], fraction), segmentIndex: startIndex, fraction, distance, heading: initialBearing(route[startIndex], route[endIndex]) };
}

export function splitRouteAtDistance(route: Coordinates[], cumulative: number[], distance: number) {
  if (!route.length) return { travelled: [] as Coordinates[], remaining: [] as Coordinates[] };
  const located = locatePointAlongRoute(route, cumulative, distance);
  const point = located.coordinate;
  return { travelled: [...route.slice(0, located.segmentIndex + 1), point], remaining: [point, ...route.slice(located.segmentIndex + 1)] };
}

export function applyOffsetMeters(origin: Coordinates, bearingDegrees: number, distanceMeters: number): Coordinates {
  const angular = distanceMeters / EARTH_RADIUS_METERS; const bearing = radians(bearingDegrees); const latitude = radians(origin.latitude); const longitude = radians(origin.longitude);
  const destinationLatitude = Math.asin(Math.sin(latitude) * Math.cos(angular) + Math.cos(latitude) * Math.sin(angular) * Math.cos(bearing));
  const destinationLongitude = longitude + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(latitude), Math.cos(angular) - Math.sin(latitude) * Math.sin(destinationLatitude));
  return { latitude: degrees(destinationLatitude), longitude: ((degrees(destinationLongitude) + 540) % 360) - 180 };
}

export function projectCoordinateOntoSegment(point: Coordinates, start: Coordinates, end: Coordinates) {
  const latitudeScale = 111_320; const longitudeScale = latitudeScale * Math.cos(radians(point.latitude));
  const px = (point.longitude - start.longitude) * longitudeScale; const py = (point.latitude - start.latitude) * latitudeScale;
  const ex = (end.longitude - start.longitude) * longitudeScale; const ey = (end.latitude - start.latitude) * latitudeScale;
  const denominator = ex * ex + ey * ey; const fraction = denominator === 0 ? 0 : clamp((px * ex + py * ey) / denominator, 0, 1);
  const coordinate = interpolateCoordinate(start, end, fraction);
  return { coordinate, fraction, distanceMeters: haversineDistance(point, coordinate) };
}

export function nearestPointOnRoute(point: Coordinates, route: Coordinates[], cumulative = cumulativeRouteDistances(route)) {
  if (!route.length) throw new Error('Route geometry is empty.');
  if (route.length === 1) return { coordinate: route[0], segmentIndex: 0, fraction: 0, distanceFromRoute: haversineDistance(point, route[0]), distanceAlongRoute: 0 };
  let best = { coordinate: route[0], segmentIndex: 0, fraction: 0, distanceFromRoute: Number.POSITIVE_INFINITY, distanceAlongRoute: 0 };
  for (let index = 0; index < route.length - 1; index += 1) {
    const projection = projectCoordinateOntoSegment(point, route[index], route[index + 1]);
    if (projection.distanceMeters < best.distanceFromRoute) best = { coordinate: projection.coordinate, segmentIndex: index, fraction: projection.fraction, distanceFromRoute: projection.distanceMeters, distanceAlongRoute: (cumulative[index] ?? 0) + ((cumulative[index + 1] ?? cumulative[index] ?? 0) - (cumulative[index] ?? 0)) * projection.fraction };
  }
  return best;
}
