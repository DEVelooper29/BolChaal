import { describe, expect, it } from 'vitest';
import { avatarRenderTuning, avatarTuning, simulationAvatar, createCyclist, createSportsCar, wheelAngle, crankAngle } from '@/lib/map/navigationAvatars';

describe('navigation avatars', () => {
  it('maps the four simulation presets to their respective models', () => {
    expect([1.389,4.167,8.333,16.667].map(simulationAvatar)).toEqual(['pedestrian','cyclist','car','sports-car']);
    expect(simulationAvatar(null)).toBe('car');
  });
  it('preserves car tuning and corrects procedural model heading', () => {
    const tuning={modelScale:2.5,yawDegrees:90,altitudeMeters:0};
    expect(avatarTuning('car',tuning)).toEqual(tuning);
    expect(avatarTuning('pedestrian',tuning)).toEqual({...tuning,modelScale:6,yawDegrees:270});
    expect(avatarTuning('sports-car',tuning)).toEqual({...tuning,yawDegrees:270});
    expect(avatarTuning('cyclist',tuning).modelScale).toBeCloseTo(5.25);
  });
  it('scales only the visible pedestrian to 65 percent of its original size', () => {
    const tuning={modelScale:2.5,yawDegrees:90,altitudeMeters:0};
    const rendered=avatarRenderTuning('pedestrian',tuning);
    expect(rendered.modelScale).toBeCloseTo(3.9);
    expect(rendered.yawDegrees).toBe(270);
    expect(avatarTuning('pedestrian',tuning).modelScale).toBe(6);
    for (const avatar of ['car','cyclist','sports-car'] as const) {
      expect(avatarRenderTuning(avatar,tuning)).toEqual(avatarTuning(avatar,tuning));
    }
  });
  it('rotates wheels proportionally to rendered distance and radius', () => {
    expect(wheelAngle(.34*2, .34, 2)).toBeCloseTo(-1);
    expect(crankAngle(.34*2*Math.PI-.001,1)).toBeCloseTo(crankAngle(.34*2*Math.PI+.001,1),2);
  });
  it('animates pedals and wheels without replacing meshes', () => {
    const cyclist=createCyclist();
    const foot=cyclist.root.getObjectByName('pedal-foot')!;
    const wheel=cyclist.root.getObjectByName('wheel')!;
    const initial=foot.position.clone();
    cyclist.pose(1,5.25,true);
    expect(foot.position.equals(initial)).toBe(false);
    expect(wheel.rotation.z).not.toBe(0);
    const paused=foot.position.clone();
    cyclist.pose(1,5.25,false);
    expect(foot.position.equals(paused)).toBe(true);
  });
  it('animates all four sports car wheels', () => {
    const car=createSportsCar();const wheels=car.root.children.filter(child=>child.name==='wheel');
    expect(wheels).toHaveLength(4);
    car.pose(1,2.5,true);
    expect(wheels.every(w=>w.rotation.z!==0)).toBe(true);
  });
});
