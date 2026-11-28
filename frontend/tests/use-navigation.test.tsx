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
});
