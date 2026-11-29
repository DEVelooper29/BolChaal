import { describe, expect, it, vi } from 'vitest';
import { cumulativeRouteDistances } from '@/lib/navigation/geo';
import {
  chaseCameraTarget,
  chaseTuningForAvatar,
  DEFAULT_CHASE_TUNING,
  NavigationPresentationController,
  type NavigationPresentationSnapshot,
} from '@/lib/map/navigationPresentation';

const geometry = [
  { latitude: 12.93, longitude: 77.71 },
  { latitude: 12.93, longitude: 77.711 },
  { latitude: 12.931, longitude: 77.711 },
];
const cumulativeDistances = cumulativeRouteDistances(geometry);

function harness(reducedMotion = false, viewport = { width: 390, height: 844 }) {
  let now = 0;
  let nextId = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const listeners = new Map<string, Set<(event: { originalEvent?: unknown }) => void>>();
  const map = {
    jumpTo: vi.fn(),
    getContainer: () => ({ clientWidth: viewport.width, clientHeight: viewport.height }),
    getMinZoom: () => 0,
    getMaxZoom: () => 22,
    getMaxPitch: () => 85,
    on: (name: string, listener: (event: { originalEvent?: unknown }) => void) => {
      const set = listeners.get(name) ?? new Set(); set.add(listener); listeners.set(name, set);
    },
    off: (name: string, listener: (event: { originalEvent?: unknown }) => void) => listeners.get(name)?.delete(listener),
  };
  const poses: Array<{ distance: number; heading: number }> = [];
  const controller = new NavigationPresentationController({
    map,
    setVehiclePose: pose => poses.push({ distance: pose.distance, heading: pose.heading }),
    requestFrame: callback => { const id = nextId++; frames.set(id, callback); return id; },
    cancelFrame: id => frames.delete(id),
    now: () => now,
    reducedMotion,
  });
  const step = (milliseconds: number) => {
    now += milliseconds;
    const callbacks = [...frames.values()]; frames.clear();
    callbacks.forEach(callback => callback(now));
  };
  const emit = (name: string, originalEvent: unknown = {}) => listeners.get(name)?.forEach(listener => listener({ originalEvent }));
  return { controller, map, poses, frames, step, emit, listeners };
}

const snapshot = (overrides: Partial<NavigationPresentationSnapshot> = {}): NavigationPresentationSnapshot => ({
  geometry,
  cumulativeDistances,
  routeLength: cumulativeDistances.at(-1)!,
  authoritativeDistance: 0,
  speedMps: 10,
  multiplier: 1,
  status: 'navigating',
  ...overrides,
});

describe('NavigationPresentationController', () => {
  it('invokes native animation methods with the browser global as their receiver', () => {
    const frame = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return 7;
    });
    const cancel = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
    });
    vi.stubGlobal('requestAnimationFrame', frame);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const h = harness();
    const controller = new NavigationPresentationController({ map: h.map, setVehiclePose: () => {}, now: () => 0 });
    expect(() => controller.updateSnapshot(snapshot())).not.toThrow();
    controller.destroy();
    expect(frame).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(7);
    vi.unstubAllGlobals();
  });

  it('uses the racing camera defaults and one shared frame for vehicle and camera', () => {
    expect(DEFAULT_CHASE_TUNING).toMatchObject({ pitch: 70, zoom: 18.5, cameraLookaheadMeters: 35, screenY: 0.73 });
    const h = harness();
    h.controller.updateSnapshot(snapshot());
    expect(h.frames.size).toBe(1);
    h.step(100);
    expect(h.poses.at(-1)!.distance).toBeCloseTo(1, 4);
    expect(h.map.jumpTo).toHaveBeenCalledTimes(1);
    expect(h.map.jumpTo.mock.lastCall![0].padding.top).toBe(422);
    expect(h.map.jumpTo.mock.lastCall![0].padding.left).toBeCloseTo(46.8);
    const compact = harness(false, { width: 360, height: 800 });
    compact.controller.updateSnapshot(snapshot()); compact.step(100);
    expect(compact.map.jumpTo.mock.lastCall![0].padding.top).toBe(400);
    expect(compact.map.jumpTo.mock.lastCall![0].padding.left).toBeCloseTo(43.2);
    const desktop = harness(false, { width: 1440, height: 900 });
    desktop.controller.updateSnapshot(snapshot()); desktop.step(100);
    expect(desktop.map.jumpTo.mock.lastCall![0].padding.bottom).toBeCloseTo(900 * 0.46, 5);
    expect(desktop.map.jumpTo.mock.lastCall![0].padding.top).toBe(0);
  });

  it('anchors the actual vehicle at 56% width and 75% height on mobile, including at turns', () => {
    const distance = cumulativeDistances[1];
    const target = chaseCameraTarget(geometry, cumulativeDistances, distance, DEFAULT_CHASE_TUNING, 844, 390);
    expect(target.center[0]).toBeCloseTo(geometry[1].longitude, 7);
    expect(target.center[1]).toBeCloseTo(geometry[1].latitude, 7);
    expect((390 + target.padding.left - target.padding.right) / 2 / 390).toBeCloseTo(0.56);
    expect((844 + target.padding.top - target.padding.bottom) / 2 / 844).toBeCloseTo(0.75);
    expect(target.bearing).toBeCloseTo(0);
  });

  it('uses a closer horizon-facing walking profile without mutating car or cycle tuning', () => {
    const walking = chaseTuningForAvatar(DEFAULT_CHASE_TUNING, 'pedestrian');
    expect(walking).toMatchObject({ pitch: 78, zoom: 20, cameraLookaheadMeters: 0, bearingLookaheadMeters: 6 });
    expect(chaseTuningForAvatar(DEFAULT_CHASE_TUNING, 'car')).toBe(DEFAULT_CHASE_TUNING);
    expect(chaseTuningForAvatar(DEFAULT_CHASE_TUNING, 'cyclist')).toBe(DEFAULT_CHASE_TUNING);
    const target = chaseCameraTarget(geometry, cumulativeDistances, 0, DEFAULT_CHASE_TUNING, 844, 390, 'pedestrian');
    expect(target).toMatchObject({ pitch: 78, zoom: 20, center: [geometry[0].longitude, geometry[0].latitude], padding: { top: 422, bottom: 0 } });
    const h = harness(true);
    h.controller.updateSnapshot(snapshot()); h.step(16);
    h.controller.updateTuning(DEFAULT_CHASE_TUNING, 'pedestrian');
    expect(h.map.jumpTo.mock.lastCall![0]).toMatchObject({ pitch: 78, zoom: 20 });
    h.controller.updateTuning(DEFAULT_CHASE_TUNING, 'cyclist');
    expect(h.map.jumpTo.mock.lastCall![0]).toMatchObject({ pitch: 70, zoom: 18.5 });
    h.controller.destroy();
  });

  it('hands off directly to following after the shared-element transition', () => {
    const h = harness();
    const frames: FrameRequestCallback[] = [];
    const controller = new NavigationPresentationController({
      map: h.map, setVehiclePose: () => {}, initialFollowing: true,
      requestFrame: callback => { frames.push(callback); return 1; }, cancelFrame: () => {}, now: () => 0,
    });
    controller.updateSnapshot(snapshot({ speedMps: 0 }));
    frames[0]?.(16);
    expect(controller.getCameraState()).toBe('following');
    expect(h.map.jumpTo.mock.lastCall![0]).toMatchObject({ pitch: 70, zoom: 18.5 });
    controller.destroy();
  });

  it('transitions cinematically and anticipates a turn without rotating the vehicle early', () => {
    const h = harness();
    h.controller.updateSnapshot(snapshot({ authoritativeDistance: cumulativeDistances[1] - 10, speedMps: 0 }));
    h.step(700);
    expect(h.poses.at(-1)!.heading).toBeCloseTo(90, 0);
    expect(h.map.jumpTo.mock.lastCall![0].bearing).toBeCloseTo(0, 0);
    expect(h.map.jumpTo.mock.lastCall![0].pitch).toBeGreaterThan(0);
    expect(h.map.jumpTo.mock.lastCall![0].pitch).toBeLessThan(70);
    h.step(700);
    expect(h.map.jumpTo.mock.lastCall![0]).toMatchObject({ pitch: 70, zoom: 18.5 });
    expect(h.controller.getCameraState()).toBe('following');
  });

  it('is frame-rate independent and clamps extrapolation without skipping the route end', () => {
    const a = harness(); a.controller.updateSnapshot(snapshot()); a.step(500);
    const b = harness(); b.controller.updateSnapshot(snapshot()); b.step(250); b.step(250);
    expect(a.poses.at(-1)!.distance).toBeCloseTo(b.poses.at(-1)!.distance, 5);
    a.controller.updateSnapshot(snapshot({ authoritativeDistance: cumulativeDistances.at(-1)! - 1, speedMps: 1000 }));
    a.step(1000);
    expect(a.poses.at(-1)!.distance).toBe(cumulativeDistances.at(-1));
  });

  it('stops animation while paused and resumes from authoritative progress', () => {
    const h = harness(); h.controller.updateSnapshot(snapshot()); h.step(100);
    h.controller.updateSnapshot(snapshot({ status: 'paused', authoritativeDistance: 1 }));
    expect(h.frames.size).toBe(0);
    const count = h.poses.length; h.step(1000); expect(h.poses).toHaveLength(count);
    h.controller.updateSnapshot(snapshot({ authoritativeDistance: 1 })); h.step(100);
    expect(h.poses.at(-1)!.distance).toBeGreaterThan(1);
  });

  it('snaps to the correct route tangent when seeking or resetting while not running', () => {
    const h = harness(); h.controller.updateSnapshot(snapshot()); h.step(100);
    h.controller.updateSnapshot(snapshot({ status: 'paused', authoritativeDistance: cumulativeDistances[1] + 5 }));
    expect(h.poses.at(-1)!.distance).toBeCloseTo(cumulativeDistances[1] + 5, 5);
    expect(h.poses.at(-1)!.heading).toBeCloseTo(0, 0);
  });

  it('suspends following for manual interaction and smoothly recenters on request', () => {
    const h = harness(); h.controller.updateSnapshot(snapshot()); h.step(100);
    h.emit('dragstart'); h.step(100);
    expect(h.controller.getCameraState()).toBe('exploring');
    const cameraWrites = h.map.jumpTo.mock.calls.length; h.step(100);
    expect(h.map.jumpTo).toHaveBeenCalledTimes(cameraWrites);
    h.controller.recenter(); h.step(100);
    expect(h.controller.getCameraState()).toBe('recentering');
    expect(h.map.jumpTo.mock.calls.length).toBeGreaterThan(cameraWrites);
  });

  it('makes reduced-motion transitions immediate and cleans up frames and listeners', () => {
    const h = harness(true); h.controller.updateSnapshot(snapshot()); h.step(16);
    expect(h.map.jumpTo.mock.lastCall![0]).toMatchObject({ pitch: 70, zoom: 18.5 });
    h.controller.destroy();
    expect(h.frames.size).toBe(0);
    expect([...h.listeners.values()].every(set => set.size === 0)).toBe(true);
  });
});
