import * as THREE from 'three';
import type { VehicleTuning } from './vehicleTransform';

// Pedestrian geometry faces +X. The car GLB uses the opposite convention.
// Give the smaller human silhouette its own presentation multiplier.
export const PEDESTRIAN_SCALE_MULTIPLIER = 2.4;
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
  // Stylized silver-haired character, inspired by the supplied portrait.
  const skin = new THREE.MeshStandardMaterial({ color: 0xc99572, roughness: .78 });
  const jacket = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: .38, metalness: .08 });
  const leatherTrim = new THREE.MeshStandardMaterial({ color: 0x34383d, roughness: .49, metalness: .10 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: .92 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0x17191b, roughness: .48 });
  const sole = new THREE.MeshStandardMaterial({ color: 0x777b7b, roughness: .85 });
  const hair = new THREE.MeshStandardMaterial({ color: 0xa6a7aa, roughness: .75 });
  const hairLight = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: .76 });
  const frames = new THREE.MeshStandardMaterial({ color: 0x353335, roughness: .35, metalness: .55 });
  const zipper = new THREE.MeshStandardMaterial({ color: 0x909398, roughness: .4, metalness: .55 });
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
  mesh(torso, capsule(.18,.49), jacket, 0,.31,0).scale.set(.80,1,1.18);
  // Raised leather collar, shoulder panels and back seams are visible in chase view.
  mesh(torso, new THREE.CylinderGeometry(.10,.125,.09,14), jacket, 0,.535,0).scale.set(.9,1,1.12);
  mesh(torso, new THREE.BoxGeometry(.022,.32,.014), zipper, .141,.32,0);
  mesh(torso, new THREE.BoxGeometry(.035,.04,.023), zipper, .154,.45,0);
  mesh(torso, new THREE.BoxGeometry(.018,.018,.29), leatherTrim, -.135,.39,0);
  mesh(torso, new THREE.BoxGeometry(.016,.30,.013), leatherTrim, -.145,.30,0);
  for (const side of [-1,1]) {
    mesh(torso, new THREE.BoxGeometry(.018,.019,.095), leatherTrim, .131,.36,side*.10);
    mesh(torso, new THREE.BoxGeometry(.016,.014,.082), zipper, .135,.36,side*.10);
  }
  mesh(torso, new THREE.CylinderGeometry(.071,.08,.10,12), skin, 0,.58,0);
  const head = joint(torso, .015,.725,0);
  head.name = 'silver-haired-head';
  mesh(head, new THREE.SphereGeometry(.132,20,14), skin, 0,0,0).scale.set(.91,1.13,.95);
  mesh(head, new THREE.SphereGeometry(.095,16,10), skin, .025,-.075,0).scale.set(1,.82,1.03);
  mesh(head, new THREE.SphereGeometry(.032,10,8), skin, .129,-.005,0).scale.set(1.1,1,.77);
  mesh(head, new THREE.BoxGeometry(.009,.009,.055), frames, .108,-.065,0);
  // Sculpted swept-back silver hair: overlapping shapes, not a helmet.
  mesh(head, new THREE.SphereGeometry(.133,20,12,0,Math.PI*2,0,Math.PI*.58), hair, -.014,.042,0).scale.set(1.05,1.10,1.02);
  for (let i=0;i<6;i++) {
    const lock = mesh(head, new THREE.SphereGeometry(.087,12,8), i%2 ? hair : hairLight, -.025+i*.013,.119-Math.abs(i-2)*.006,-.066+i*.026);
    lock.scale.set(1.32,.43,.38);
    lock.rotation.y = -.34;
    lock.rotation.z = .13;
  }
  for (const side of [-1,1]) {
    mesh(head,new THREE.SphereGeometry(.037,12,8),skin,-.012,-.005,side*.123).scale.set(.7,1,.55);
    mesh(head,new THREE.SphereGeometry(.061,12,8),hair,-.052,.035,side*.095).scale.set(.95,1.18,.62);
    // Thin rounded spectacle rims sit in the YZ plane, facing +X.
    const rim = mesh(head,new THREE.TorusGeometry(.044,.0045,7,24),frames,.118,.019,side*.058);
    rim.rotation.y = Math.PI/2;
    rim.scale.set(1.10,.82,1);
    mesh(head,new THREE.SphereGeometry(.010,10,6),frames,.108,.015,side*.057);
    mesh(head,new THREE.BoxGeometry(.106,.009,.009),frames,.065,.031,side*.106);
    mesh(head,new THREE.BoxGeometry(.009,.008,.059),hair,.107,.068,side*.058);
  }
  mesh(head,new THREE.BoxGeometry(.009,.008,.031),frames,.12,.027,0);
  const legs: Leg[] = [];
  const arms: Arm[] = [];
  for (const side of [-1,1]) {
    const hip = joint(hips,0,0,side*.105);
    mesh(hip,capsule(.071,UPPER),pants,0,-UPPER/2,0);
    const knee = joint(hip,0,-UPPER,0);
    mesh(knee,capsule(.058,LOWER),pants,0,-LOWER/2,0);
    const ankle = joint(knee,0,-LOWER,0);
    mesh(ankle,new THREE.BoxGeometry(.23,.085,.13),shoe,.052,.012,0);
    mesh(ankle,new THREE.BoxGeometry(.235,.023,.134),sole,.052,-.039,0);
    legs.push({hip,knee,ankle});
    const shoulder = joint(torso,0,.44,side*.205);
    mesh(shoulder,capsule(.061,.28),jacket,0,-.14,0);
    mesh(shoulder,new THREE.SphereGeometry(.066,12,8),leatherTrim,0,-.025,0).scale.set(1,.65,1);
    const elbow = joint(shoulder,0,-.28,0);
    mesh(elbow,capsule(.052,.23),jacket,0,-.115,0);
    mesh(elbow,new THREE.CylinderGeometry(.049,.049,.034,10),leatherTrim,0,-.218,0);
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
