// @vitest-environment jsdom
import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';
import MapRouteLayers, { routeRevealDurationMs } from '@/components/map/MapRouteLayers';

afterEach(() => vi.unstubAllGlobals());

it('scales reveal duration with route distance and clamps the bounds', () => {
  expect(routeRevealDurationMs(0)).toBe(800);
  expect(routeRevealDurationMs(111)).toBe(800);
  expect(routeRevealDurationMs(500)).toBeCloseTo(894.427);
  expect(routeRevealDurationMs(1000)).toBeCloseTo(1264.911);
  expect(routeRevealDurationMs(2500)).toBe(2000);
  expect(routeRevealDurationMs(5000)).toBeCloseTo(2828.427);
  expect(routeRevealDurationMs(10000)).toBe(3500);
  expect(routeRevealDurationMs(20000)).toBe(3500);
});

it('draws the route over its adaptive duration without jumping to the end on enrichment rerenders', () => {
  vi.stubGlobal('React', React);
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { callbacks.set(++nextId, cb); return nextId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const tick = (time: number) => act(() => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending.forEach(callback => callback(time));
  });
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
    addLayer: vi.fn(),
  } as unknown as MapLibreMap;
  const geometry = [{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: .001 }];
  const cumulativeDistances = [0, 111];
  const onRevealComplete = vi.fn();
  const props = { map, ready: true, travelled: [], remaining: geometry, geometry, cumulativeDistances, revealRouteId: 'route', onRevealComplete };
  const { rerender } = render(<MapRouteLayers {...props}/>);
  const lastLongitude = () => sources.get('route-remaining')!.setData.mock.calls.at(-1)![0].geometry.coordinates.at(-1)?.[0];
  tick(0);
  const duration = routeRevealDurationMs(cumulativeDistances.at(-1)!);
  tick(duration / 2);
  expect(lastLongitude()).toBeCloseTo(.0005, 7);
  // A new array reference is typical when the complete agent turn arrives.
  rerender(<MapRouteLayers {...props} remaining={[...geometry]}/>);
  expect(lastLongitude()).toBeCloseTo(.0005, 7);
  expect(onRevealComplete).not.toHaveBeenCalled();
  tick(duration);
  expect(lastLongitude()).toBeCloseTo(.001, 7);
  expect(onRevealComplete).toHaveBeenCalledOnce();
  expect(onRevealComplete).toHaveBeenCalledWith('route');
});
