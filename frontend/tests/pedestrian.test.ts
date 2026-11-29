import { describe, expect, it } from 'vitest';
import { createPedestrian, pedestrianTuning, walkingFoot, walkingPhase } from '@/lib/map/pedestrian';

describe('distance-driven pedestrian gait', () => {
  it('uses native 1× pedestrian scale independently of car scale and preserves heading correction', () => {
    const car = { modelScale: 2.5, yawDegrees: 90, altitudeMeters: 0 };
    expect(pedestrianTuning(car)).toEqual({ modelScale: 1, yawDegrees: 270, altitudeMeters: 0 });
    expect(pedestrianTuning({ ...car, modelScale: .4 }).modelScale).toBe(1);
    expect(car.modelScale).toBe(2.5);
  });
  it('keeps a planted foot fixed relative to the ground during stance', () => {
    const scale = 2.5;
    const distance = .30;
    const start = walkingFoot(walkingPhase(0,scale));
    const next = walkingFoot(walkingPhase(distance,scale));
    expect((next.x-start.x)*scale+distance).toBeCloseTo(0);
    expect(next.lift).toBe(0);
  });
  it('lifts a swinging foot and repeats smoothly each cycle', () => {
    expect(walkingFoot(.8).lift).toBeCloseTo(.15);
    expect(walkingFoot(1).x).toBeCloseTo(walkingFoot(0).x);
    expect(walkingFoot(.6).lift).toBeCloseTo(0);
  });
  it('animates articulated limbs and restores a standing pose', () => {
    const pedestrian = createPedestrian();
    const initial = pedestrian.root.children[0].position.y;
    pedestrian.pose(.3,2.5,true);
    expect(pedestrian.root.children[0].position.y).not.toBe(initial);
    pedestrian.pose(.3,2.5,false);
    expect(pedestrian.root.children[0].position.y).toBe(initial);
  });
});
