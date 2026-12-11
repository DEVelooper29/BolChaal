// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigation } from '@/hooks/useNavigation';
import { cumulativeRouteDistances } from '@/lib/navigation/geo';
import type { RouteResult } from '@/types';

const geometry = [{ latitude: 12.93, longitude: 77.71 }, { latitude: 12.93001, longitude: 77.71 }];
const cumulativeDistances = cumulativeRouteDistances(geometry);
const route = { routeId: 'short', distanceMeters: 1, durationSeconds: 1, geometry, cumulativeDistances, geometryLengthMeters: cumulativeDistances[1], snappedStart: geometry[0], snappedDestination: geometry[1], steps: [], landmarks: [], landmarkStatus: 'available', attribution: 'test' } satisfies RouteResult;

describe('useNavigation lifecycle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('reaches arrived and removes provider timers on unmount', () => {
    const { result, unmount } = renderHook(() => useNavigation({ route }));
    act(() => result.current.controls.start());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.state.status).toBe('arrived');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores duplicate starts and starts no provider until explicitly requested', () => {
    const onEvent = vi.fn();
    const { result, unmount } = renderHook(() => useNavigation({ route, onEvent }));
    expect(vi.getTimerCount()).toBe(0);
    act(() => { result.current.controls.start(); result.current.controls.start(); });
    expect(onEvent.mock.calls.filter(([event]) => event.type === 'NAVIGATION_STARTED')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    act(() => result.current.controls.stop(false));
    expect(vi.getTimerCount()).toBe(0);
    unmount();
  });

  it('replaces an active simulated route without starting a second journey', () => {
    const onEvent = vi.fn();
    const longer = { ...route, routeId: 'long', geometry: [geometry[0], { latitude: 12.94, longitude: 77.71 }], cumulativeDistances: [0, 1112], geometryLengthMeters: 1112 };
    const replacement = { ...longer, routeId: 'replacement' };
    const { result, rerender, unmount } = renderHook(({ activeRoute }) => useNavigation({ route: activeRoute, onEvent }), { initialProps: { activeRoute: longer } });
    act(() => result.current.controls.start());
    act(() => result.current.controls.setMultiplier(2));
    act(() => result.current.controls.startDeviation(80));
    rerender({ activeRoute: replacement });
    expect(result.current.state.status).toBe('navigating');
    expect(result.current.state.activeRoute?.routeId).toBe('replacement');
    expect(result.current.state.simulationMultiplier).toBe(2);
    expect(onEvent.mock.calls.filter(([event]) => event.type === 'NAVIGATION_STARTED')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the reset pose published so restarting does not recreate presentation state', () => {
    const { result } = renderHook(() => useNavigation({ route }));
    act(() => result.current.controls.start());
    act(() => vi.advanceTimersByTime(400));
    act(() => result.current.controls.reset());
    expect(result.current.state.status).toBe('route_ready');
    expect(result.current.state.currentLocation).toMatchObject(geometry[0]);
    expect(result.current.state.distanceTravelled).toBe(0);
  });
});
