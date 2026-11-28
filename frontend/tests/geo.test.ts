import { describe, expect, it } from 'vitest';
import {
  applyOffsetMeters, cumulativeRouteDistances, haversineDistance,
  initialBearing, interpolateCoordinate, locatePointAlongRoute,
  nearestPointOnRoute, projectCoordinateOntoSegment, splitRouteAtDistance,
} from '@/lib/navigation/geo';

const A = { latitude: 12.93315, longitude: 77.71495 };
const B = { latitude: 12.93415, longitude: 77.71495 };

describe('navigation geometry', () => {
  it('calculates haversine distance in metres', () => {
    expect(haversineDistance(A, B)).toBeCloseTo(111.2, 0);
    expect(haversineDistance(A, A)).toBe(0);
  });

  it('calculates normalized initial bearings', () => {
    expect(initialBearing(A, B)).toBeCloseTo(0, 1);
    expect(initialBearing(A, { ...A, longitude: A.longitude + 0.001 })).toBeCloseTo(90, 1);
  });

  it('interpolates and clamps coordinates', () => {
    expect(interpolateCoordinate(A, B, 0.5).latitude).toBeCloseTo(12.93365, 6);
    expect(interpolateCoordinate(A, B, 2)).toEqual(B);
  });

  it('builds cumulative distances and locates segments despite duplicates', () => {
    const route = [A, A, B];
    const cumulative = cumulativeRouteDistances(route);
    expect(cumulative).toHaveLength(3);
    const point = locatePointAlongRoute(route, cumulative, cumulative[2] / 2);
    expect(point.coordinate.latitude).toBeCloseTo(12.93365, 5);
    expect(point.segmentIndex).toBe(1);
  });

  it('splits travelled and remaining sections at an interpolated point', () => {
    const route = [A, B, { latitude: 12.93515, longitude: 77.71495 }];
    const cumulative = cumulativeRouteDistances(route);
    const split = splitRouteAtDistance(route, cumulative, cumulative[1] / 2);
    expect(split.travelled).toHaveLength(2);
    expect(split.remaining).toHaveLength(3);
    expect(split.travelled.at(-1)).toEqual(split.remaining[0]);
  });

  it('projects points and finds the nearest point along a route', () => {
    const east = applyOffsetMeters(A, 90, 10);
    const projected = projectCoordinateOntoSegment(east, A, B);
    expect(projected.distanceMeters).toBeCloseTo(10, 0);
    const nearest = nearestPointOnRoute(east, [A, B], cumulativeRouteDistances([A, B]));
    expect(nearest.distanceFromRoute).toBeCloseTo(10, 0);
    expect(nearest.distanceAlongRoute).toBeLessThan(2);
  });
});
