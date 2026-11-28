import type { Coordinates } from '@/types';
import { locatePointAlongRoute } from './geo';

export type PresentationPose = {
  coordinate: Coordinates;
  distance: number;
  heading: number;
  segmentIndex: number;
};

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));

export function advancePresentationDistance(
  currentDistance: number,
  speedMps: number,
  multiplier: number,
  elapsedSeconds: number,
  maximumPresentationDistance: number,
  routeLength: number,
) {
  const advanced = currentDistance + Math.max(0, speedMps) * Math.max(0, multiplier) * Math.max(0, elapsedSeconds);
  return clamp(advanced, 0, Math.min(Math.max(0, maximumPresentationDistance), Math.max(0, routeLength)));
}

export function samplePresentationPose(route: Coordinates[], cumulativeDistances: number[], distance: number): PresentationPose {
  const located = locatePointAlongRoute(route, cumulativeDistances, distance);
  return {
    coordinate: located.coordinate,
    distance: located.distance,
    heading: located.heading,
    segmentIndex: located.segmentIndex,
  };
}

export function shortestAngleDelta(fromDegrees: number, toDegrees: number) {
  return ((toDegrees - fromDegrees + 540) % 360) - 180;
}

export function dampingAlpha(smoothingPerSecond: number, elapsedSeconds: number) {
  return 1 - Math.exp(-Math.max(0, smoothingPerSecond) * Math.max(0, elapsedSeconds));
}

export function dampNumber(current: number, target: number, smoothingPerSecond: number, elapsedSeconds: number) {
  return current + (target - current) * dampingAlpha(smoothingPerSecond, elapsedSeconds);
}

export function dampAngle(currentDegrees: number, targetDegrees: number, smoothingPerSecond: number, elapsedSeconds: number) {
  return currentDegrees + shortestAngleDelta(currentDegrees, targetDegrees) * dampingAlpha(smoothingPerSecond, elapsedSeconds);
}
