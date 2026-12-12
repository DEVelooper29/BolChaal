import { describe, expect, it } from 'vitest';
import { createInitialNavigationState, navigationReducer, trackRouteLocation } from '@/lib/navigation/RouteTracker';
import { cumulativeRouteDistances } from '@/lib/navigation/geo';
import type { RouteResult } from '@/types';

const geometry = [{ latitude: 12.93, longitude: 77.71 }, { latitude: 12.94, longitude: 77.71 }];
const cumulativeDistances = cumulativeRouteDistances(geometry);
const route = { routeId: 'r', distanceMeters: 1500, durationSeconds: 600, geometry, cumulativeDistances, geometryLengthMeters: cumulativeDistances[1], snappedStart: geometry[0], snappedDestination: geometry[1], steps: [], landmarks: [], landmarkStatus: 'available', attribution: 'x' } satisfies RouteResult;

describe('navigation state', () => {
  it('transitions through ready, navigating, paused, stopped and arrived', () => {
    let state = navigationReducer(createInitialNavigationState(), { type: 'SET_ROUTE', route });
    expect(state.status).toBe('route_ready');
    state = navigationReducer(state, { type: 'START' }); expect(state.status).toBe('navigating');
    state = navigationReducer(state, { type: 'PAUSE' }); expect(state.status).toBe('paused');
    state = navigationReducer(state, { type: 'RESUME' }); expect(state.status).toBe('navigating');
    state = navigationReducer(state, { type: 'ARRIVE' }); expect(state.status).toBe('arrived');
    state = navigationReducer(state, { type: 'STOP' }); expect(state.status).toBe('stopped');
  });

  it('does not advance the abandoned route from an off-route GPS fix', () => {
    let state = navigationReducer(createInitialNavigationState(), { type: 'SET_ROUTE', route });
    state = navigationReducer(state, { type: 'START' });
    state = navigationReducer(state, { type: 'LOCATION', location: { latitude: 12.935, longitude: 77.712, heading: 0, speed: 5, accuracy: 5, timestamp: 1 } });
    expect(state.distanceTravelled).toBe(0);
    expect(state.distanceFromRoute).toBeGreaterThan(100);
    state = navigationReducer(state, { type: 'REPLACE_ROUTE', route: { ...route, routeId: 'new' } });
    expect(state.status).toBe('navigating');
    expect(state.activeRoute?.routeId).toBe('new');
  });

  it('projects observed locations and derives internally consistent remaining values', () => {
    const midpoint = { latitude: 12.935, longitude: 77.71, heading: 0, speed: 5, accuracy: 10, timestamp: 1 };
    const tracked = trackRouteLocation(route, midpoint);
    expect(tracked.routeProgress).toBeCloseTo(0.5, 1);
    expect(tracked.remainingDistance).toBeCloseTo(route.geometryLengthMeters / 2, 0);
    expect(tracked.estimatedRemainingDuration).toBeCloseTo(300, 0);
    expect(tracked.distanceFromRoute).toBeLessThan(1);
  });
});
