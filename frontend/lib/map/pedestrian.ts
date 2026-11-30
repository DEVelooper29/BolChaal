import * as THREE from 'three';
import type { VehicleTuning } from './vehicleTransform';

// Pedestrian geometry faces +X. The car GLB uses the opposite convention.
// Restore the original model tuning. The separate presentation multiplier
// applies only when drawing the character and animating its visible limbs.
export const PEDESTRIAN_SCALE_MULTIPLIER = 2.4;
export const PEDESTRIAN_DISPLAY_SCALE = 0.55;
export function pedestrianTuning(tuning: VehicleTuning): VehicleTuning {
  return { ...tuning, modelScale: tuning.modelScale * PEDESTRIAN_SCALE_MULTIPLIER, yawDegrees: tuning.yawDegrees + 180 };
}
const CYCLE_METERS = 1.25;
const UPPER = .43;
const LOWER = .43;
const STANCE = .60;

type Leg = { hip: THREE.Group; knee: THREE.Group; ankle: THREE.Group };
type Arm = { shoulder: THREE.Group; elbow: THREE.Group };

export function walkingPhase(distanceMeters: number, modelScale: number) {
  return ((Math.max(0, distanceMeters) / (CYCLE_METERS * Math.max(.1, modelScale))) % 1 + 1) % 1;
}

/** During stance the foot travels backward exactly as the root advances. */
export function walkingFoot(phase: number) {
  const p = ((phase % 1) + 1) % 1;
  const reach = CYCLE_METERS * STANCE / 2;
  if (p < STANCE) return { x: reach - CYCLE_METERS * p, lift: 0 };
  const swing = (p - STANCE) / (1 - STANCE);
  const smooth = swing * swing * (3 - 2 * swing);
  return { x: -reach + 2 * reach * smooth, lift: .15 * Math.sin(Math.PI * swing) };
}

export function createPedestrian() {
  const root = new THREE.Group();
  root.name = 'walking-pedestrian';
  const torso = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xc58d64, roughness: .9 });
  const jacket = new THREE.MeshStandardMaterial({ color: 0x176448, roughness: .85 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x293f48, roughness: .9 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0xecece2, roughness: .85 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x352c26, roughness: .95 });
  const pack = new THREE.MeshStandardMaterial({ color: 0xcfa56c, roughness: .85 });
  const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x,y,z); parent.add(part); return part;
  };
  const joint = (parent: THREE.Group, x: number, y: number, z: number) => {
    const group = new THREE.Group(); group.position.set(x,y,z); parent.add(group); return group;
  };
  const capsule = (radius: number, length: number) => new THREE.CapsuleGeometry(radius, Math.max(0, length - radius * 2), 4, 8);
  const hips = joint(root, 0, .82, 0);
  hips.add(torso);
  mesh(torso, new THREE.BoxGeometry(.23,.18,.32), pants, 0,.05,0);
  mesh(torso, capsule(.17,.47), jacket, 0,.31,0).scale.set(.78,1,1.14);
  mesh(torso, new THREE.CylinderGeometry(.071,.08,.10,10), skin, 0,.58,0);
  mesh(torso, new THREE.SphereGeometry(.125,12,9), skin, .015,.72,0).scale.set(.92,1.12,.95);
  mesh(torso, new THREE.SphereGeometry(.126,12,8,0,Math.PI*2,0,Math.PI*.53), hair, .005,.77,0);
  mesh(torso, new THREE.BoxGeometry(.14,.30,.25), pack, -.17,.33,0);
  // A small nose and dark hair make forward direction visually legible.
  mesh(torso, new THREE.SphereGeometry(.035,8,6), skin, .124,.72,0);
  const legs: Leg[] = [];
  const arms: Arm[] = [];
  for (const side of [-1,1]) {
    const hip = joint(hips,0,0,side*.105);
    mesh(hip,capsule(.071,UPPER),pants,0,-UPPER/2,0);
    const knee = joint(hip,0,-UPPER,0);
    mesh(knee,capsule(.058,LOWER),pants,0,-LOWER/2,0);
    const ankle = joint(knee,0,-LOWER,0);
    mesh(ankle,new THREE.BoxGeometry(.22,.105,.13),shoe,.052,.005,0);
    legs.push({hip,knee,ankle});
    const shoulder = joint(torso,0,.44,side*.205);
    mesh(shoulder,capsule(.052,.28),jacket,0,-.14,0);
    const elbow = joint(shoulder,0,-.28,0);
    mesh(elbow,capsule(.043,.23),jacket,0,-.115,0);
    mesh(elbow,new THREE.SphereGeometry(.047,9,7),skin,0,-.25,0);
    arms.push({shoulder,elbow});
  }

  function poseLeg(leg: Leg, x: number, ankleY: number) {
    const y = hips.position.y - ankleY;
    const radius = Math.min(UPPER + LOWER - .001, Math.hypot(x,y));
    const direction = Math.atan2(x,y);
    const bend = Math.acos(Math.min(1,Math.max(-1,(UPPER*UPPER + radius*radius - LOWER*LOWER)/(2*UPPER*radius))));
    const knee = Math.PI - Math.acos(Math.min(1,Math.max(-1,(UPPER*UPPER + LOWER*LOWER - radius*radius)/(2*UPPER*LOWER))));
    leg.hip.rotation.z = direction + bend;
    leg.knee.rotation.z = -knee;
    leg.ankle.rotation.z = -(leg.hip.rotation.z + leg.knee.rotation.z);
  }

  function pose(distance: number, scale: number, moving: boolean) {
    const phase = walkingPhase(distance,scale);
    // Hip height keeps the furthest stance foot within the two-bone reach.
    hips.position.y = moving ? .80 + .014 * Math.cos(phase * Math.PI * 4) : .85;
    torso.rotation.z = moving ? -.035 : 0;
    torso.rotation.y = moving ? .085 * Math.sin(phase*Math.PI*2) : 0;
    legs.forEach((leg,i) => {
      const foot = moving ? walkingFoot(phase+i*.5) : { x: 0, lift: 0 };
      poseLeg(leg,foot.x,.055+foot.lift);
    });
    arms.forEach((arm,i) => {
      arm.shoulder.rotation.z = moving ? -.36*Math.sin((phase+i*.5)*Math.PI*2) : 0;
      arm.elbow.rotation.z = moving ? .15+.15*Math.max(0,Math.sin((phase+i*.5)*Math.PI*2)) : .08;
    });
  }
  pose(0,1,false);
  return { root, pose };
}
