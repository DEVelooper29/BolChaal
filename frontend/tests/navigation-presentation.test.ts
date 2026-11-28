import { describe, expect, it } from 'vitest';
import { cumulativeRouteDistances } from '@/lib/navigation/geo';
import {
  advancePresentationDistance,
  dampAngle,
  dampNumber,
  samplePresentationPose,
  shortestAngleDelta,
} from '@/lib/navigation/presentation';

const north = { latitude: 12.93, longitude: 77.71 };
const east = { latitude: 12.93, longitude: 77.711 };
const northEast = { latitude: 12.931, longitude: 77.711 };

describe('navigation presentation motion', () => {
  it('advances by elapsed distance independently of frame rate and never overshoots authority or route', () => {
    expect(advancePresentationDistance(10, 10, 2, 0.25, 100, 100)).toBeCloseTo(15);
    const twoFrames = advancePresentationDistance(advancePresentationDistance(10, 10, 2, 0.125, 100, 100), 10, 2, 0.125, 100, 100);
    expect(twoFrames).toBeCloseTo(15);
    expect(advancePresentationDistance(98, 20, 10, 1, 100, 100)).toBe(100);
    expect(advancePresentationDistance(60, 10, 1, 1, 50, 100)).toBe(50);
  });

  it('keeps the vehicle on route and changes tangent only after crossing a corner', () => {
    const route = [north, east, northEast];
    const cumulative = cumulativeRouteDistances(route);
    const before = samplePresentationPose(route, cumulative, cumulative[1] - 0.01);
    const after = samplePresentationPose(route, cumulative, cumulative[1] + 0.01);
    expect(before.coordinate.latitude).toBeCloseTo(north.latitude, 6);
    expect(before.heading).toBeCloseTo(90, 0);
    expect(after.coordinate.longitude).toBeCloseTo(east.longitude, 6);
    expect(after.heading).toBeCloseTo(0, 0);
  });

  it('handles duplicate points, sharp turns and U-turns without invalid poses', () => {
    const west = { latitude: north.latitude, longitude: north.longitude - 0.001 };
    const route = [north, north, east, north, west];
    const cumulative = cumulativeRouteDistances(route);
    for (const distance of [0, cumulative[2], cumulative[3], cumulative[4]]) {
      const pose = samplePresentationPose(route, cumulative, distance);
      expect(Number.isFinite(pose.coordinate.latitude)).toBe(true);
      expect(Number.isFinite(pose.heading)).toBe(true);
    }
    expect(samplePresentationPose(route, cumulative, cumulative[3] + 0.1).heading).toBeCloseTo(270, 0);
  });

  it('uses the shortest heading path through north', () => {
    expect(shortestAngleDelta(359, 1)).toBe(2);
    expect(shortestAngleDelta(1, 359)).toBe(-2);
    expect(dampAngle(359, 1, 20, 0.2)).toBeGreaterThan(359);
    expect(dampAngle(1, 359, 20, 0.2)).toBeLessThan(1);
  });

  it('uses time-based exponential damping', () => {
    const one = dampNumber(0, 100, 8, 0.2);
    const two = dampNumber(dampNumber(0, 100, 8, 0.1), 100, 8, 0.1);
    expect(two).toBeCloseTo(one, 10);
  });
});
