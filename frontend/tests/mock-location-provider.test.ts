import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLocationProvider } from '@/lib/location/MockLocationProvider';
import { cumulativeRouteDistances } from '@/lib/navigation/geo';
import type { RouteResult } from '@/types';

const geometry = [
  { latitude: 12.93315, longitude: 77.71495 },
  { latitude: 12.93315, longitude: 77.71505 },
  { latitude: 12.93415, longitude: 77.71505 },
];
const cumulativeDistances = cumulativeRouteDistances(geometry);
const route = {
  routeId: 'test', distanceMeters: 130, durationSeconds: 60, geometry,
  cumulativeDistances, geometryLengthMeters: cumulativeDistances.at(-1)!,
  snappedStart: geometry[0], snappedDestination: geometry.at(-1)!, steps: [], landmarks: [],
  landmarkStatus: 'available', attribution: 'test',
} satisfies RouteResult;

describe('MockLocationProvider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); });

  it('moves at constant physical speed over uneven geometry using elapsed time', () => {
    const updates: number[] = [];
    const provider = new MockLocationProvider(route, { updateIntervalMs: 1000, speedMps: 10 });
    provider.subscribe((_update, telemetry) => updates.push(telemetry.trueDistance));
    provider.start();
    vi.advanceTimersByTime(3000);
    expect(updates.at(-1)).toBeCloseTo(30, 5);
    expect(provider.getState().speedMps).toBe(10);
    provider.stop();
  });

  it('pauses, resumes, resets, seeks, and applies multiplier without changing reported speed', () => {
    const provider = new MockLocationProvider(route, { updateIntervalMs: 1000, speedMps: 5, timeMultiplier: 2 });
    provider.start(); vi.advanceTimersByTime(2000);
    expect(provider.getState().distance).toBeCloseTo(20, 5);
    provider.pause(); vi.advanceTimersByTime(5000);
    expect(provider.getState().distance).toBeCloseTo(20, 5);
    provider.resume(); vi.advanceTimersByTime(1000);
    expect(provider.getState().distance).toBeCloseTo(30, 5);
    provider.seek(0.5); expect(provider.getState().distance).toBeCloseTo(route.geometryLengthMeters / 2, 5);
    provider.reset(); expect(provider.getState().distance).toBe(0);
    provider.stop();
  });

  it('publishes the exact elapsed-distance pose when paused or speed changes between ticks', () => {
    const provider = new MockLocationProvider(route, { updateIntervalMs: 1000, speedMps: 10 });
    const distances: number[] = [];
    provider.subscribe((_update, telemetry) => distances.push(telemetry.trueDistance));
    provider.start();
    vi.advanceTimersByTime(500);
    provider.pause();
    expect(distances.at(-1)).toBeCloseTo(5, 5);
    provider.resume();
    vi.advanceTimersByTime(250);
    provider.setSpeed(20);
    expect(distances.at(-1)).toBeCloseTo(7.5, 5);
    provider.stop();
  });

  it('replaces routes and automatically arrives without overshooting', () => {
    const provider = new MockLocationProvider(route, { updateIntervalMs: 1000, speedMps: 1000 });
    provider.start(); vi.advanceTimersByTime(1000);
    expect(provider.getState().distance).toBe(route.geometryLengthMeters);
    expect(provider.getState().status).toBe('arrived');
    const zero = { ...route, routeId: 'zero', geometry: [geometry[0], geometry[0]], cumulativeDistances: [0, 0], geometryLengthMeters: 0 };
    provider.replaceRoute(zero);
    expect(provider.getState().distance).toBe(0);
  });

  it('emits deterministic GPS noise and sustained genuine deviation', () => {
    const first = new MockLocationProvider(route, { updateIntervalMs: 1000, noiseMeters: 15, seed: 42 });
    const second = new MockLocationProvider(route, { updateIntervalMs: 1000, noiseMeters: 15, seed: 42 });
    const a: unknown[] = []; const b: unknown[] = [];
    first.subscribe(update => a.push(update)); second.subscribe(update => b.push(update));
    first.start(); second.start(); vi.advanceTimersByTime(1000);
    expect(a).toEqual(b);
    first.startDeviation(30); vi.advanceTimersByTime(2000);
    expect(first.getState().deviationMeters).toBe(30);
    first.returnToRoute(); vi.advanceTimersByTime(1000);
    expect(first.getState().deviationMeters).toBe(0);
    first.stop(); second.stop();
  });

  it('cleans up its timer when stopped', () => {
    const provider = new MockLocationProvider(route, { updateIntervalMs: 1000 });
    provider.start();
    expect(vi.getTimerCount()).toBe(1);
    provider.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
