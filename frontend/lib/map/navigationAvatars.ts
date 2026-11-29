import * as THREE from 'three';
import type { VehicleTuning } from './vehicleTransform';
import { PEDESTRIAN_DISPLAY_SCALE, pedestrianTuning } from './pedestrian';

export type NavigationAvatar = 'car' | 'pedestrian' | 'cyclist' | 'sports-car';

export function simulationAvatar(speed: number | null): NavigationAvatar {
  if (speed === null || !Number.isFinite(speed) || speed <= 0) return 'car';
  if (speed <= 1.6) return 'pedestrian';
  if (speed <= 5.5) return 'cyclist';
  if (speed >= 13) return 'sports-car';
  return 'car';
}

export function avatarTuning(avatar: NavigationAvatar, tuning: VehicleTuning): VehicleTuning {
  if (avatar === 'pedestrian') return pedestrianTuning(tuning);
  if (avatar === 'cyclist') return { ...tuning, modelScale: tuning.modelScale * 2.1, yawDegrees: tuning.yawDegrees + 180 };
  if (avatar === 'sports-car') return { ...tuning, yawDegrees: tuning.yawDegrees + 180 };
  return tuning;
}

// Presentation-only scale: preserve the original avatar tuning and coordinates.
// Use the rendered scale for gait as well, to keep feet planted on the road.
export function avatarRenderTuning(avatar: NavigationAvatar, tuning: VehicleTuning): VehicleTuning {
  const base = avatarTuning(avatar, tuning);
  return avatar === 'pedestrian' ? { ...base, modelScale: base.modelScale * PEDESTRIAN_DISPLAY_SCALE } : base;
}

// All procedural models face +X, with Y up and Z across the road.
export function wheelAngle(distance: number, radius: number, scale: number) {
  return -Math.max(0, distance) / (radius * Math.max(.1, scale)) % (Math.PI * 2);
}
export function crankAngle(distance: number, scale: number) {
  return -Math.max(0, distance) / (.34 * Math.max(.1, scale)) * .38 % (Math.PI * 2);
}

type Point = [number, number, number];
const v = (p: Point) => new THREE.Vector3(...p);
const material = (color: number, roughness = .65, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
function mesh(parent: THREE.Group, geometry: THREE.BufferGeometry, mat: THREE.Material, p: Point = [0,0,0]) {
  const part = new THREE.Mesh(geometry, mat); part.position.set(...p); parent.add(part); return part;
}
function group(parent: THREE.Group, p: Point = [0,0,0], name = '') {
  const g = new THREE.Group(); g.name = name; g.position.set(...p); parent.add(g); return g;
}
function segment(parent: THREE.Group, mat: THREE.Material, radius: number, a: Point, b: Point) {
  const part = mesh(parent, new THREE.CylinderGeometry(radius,radius,1,10),mat);
  const up = new THREE.Vector3(0,1,0);
  const set = (from: Point, to: Point) => {
    const start=v(from), end=v(to), delta=end.clone().sub(start);
    part.position.copy(start).add(end).multiplyScalar(.5);
    part.scale.y=delta.length();
    part.quaternion.setFromUnitVectors(up,delta.normalize());
  };
  set(a,b);
  return { part, set };
}
function wheel(parent: THREE.Group, x: number, y: number, z: number, radius: number, width: number, tire: THREE.Material, rim: THREE.Material, spokes: number) {
  const pivot=group(parent,[x,y,z],'wheel');
  mesh(pivot,new THREE.TorusGeometry(radius-width*.5,width*.5,10,36),tire);
  mesh(pivot,new THREE.TorusGeometry(radius-width*.88,width*.12,6,32),rim);
  mesh(pivot,new THREE.CylinderGeometry(radius*.15,radius*.15,width*.9,12),rim).rotation.x=Math.PI/2;
  for(let i=0;i<spokes;i++){
    const a=i*2*Math.PI/spokes;
    segment(pivot,rim,Math.max(.004,width*.07),[0,0,0],[Math.cos(a)*(radius-width*.9),Math.sin(a)*(radius-width*.9),0]);
  }
  return pivot;
}

export function createCyclist() {
  const root=new THREE.Group(); root.name='cycling-rider';
  const frame=material(0x18a398,.36,.38), dark=material(0x202831), metal=material(0xc1cbd1,.4,.5);
  const jersey=material(0x245d4d), trim=material(0x94dfc3), skin=material(0xc99572,.8), pants=material(0x28343e), helmet=material(0xe3e8e3,.35), shoe=material(0x111d25);
  const r=.34, rear:Point=[-.54,r,0], front:Point=[.58,r,0], crank:Point=[-.10,.43,0], seat:Point=[-.24,.94,0], stem:Point=[.40,.91,0];
  const wheels=[wheel(root,...rear,r,.045,dark,metal,12),wheel(root,...front,r,.045,dark,metal,12)];
  for(const [a,b] of [[rear,crank],[rear,seat],[crank,seat],[seat,stem],[crank,stem]] as [Point,Point][]) segment(root,frame,.025,a,b);
  for(const side of [-1,1]) segment(root,metal,.017,[stem[0],stem[1],side*.04],[front[0],front[1],side*.045]);
  segment(root,metal,.022,stem,[.44,1.04,0]);
  segment(root,dark,.019,[.44,1.04,-.19],[.44,1.04,.19]);
  mesh(root,new THREE.BoxGeometry(.19,.046,.14),dark,[-.24,.96,0]);
  const crankRing=mesh(root,new THREE.TorusGeometry(.082,.012,6,20),metal,crank);
  crankRing.name='chainring';
  const hip:Point=[-.22,1.01,0], shoulder:Point=[.12,1.43,0];
  segment(root,jersey,.13,hip,shoulder);
  segment(root,trim,.019,[-.28,1.15,-.09],[-.04,1.45,-.09]);
  const head=mesh(root,new THREE.SphereGeometry(.115,16,12),skin,[.24,1.58,0]); head.scale.set(.95,1.12,.94);
  mesh(root,new THREE.SphereGeometry(.124,16,10,0,Math.PI*2,0,Math.PI*.56),helmet,[.23,1.63,0]).scale.set(1.15,1,1);
  mesh(root,new THREE.BoxGeometry(.1,.024,.16),dark,[.33,1.61,0]);
  const legs=[-1,1].map(side=>{
    const z=side*.105;
    const h:Point=[hip[0],hip[1],z];
    const thigh=segment(root,pants,.065,h,[.05,.76,z]);
    const shin=segment(root,pants,.05,[.05,.76,z],[crank[0],crank[1],z]);
    const foot=mesh(root,new THREE.BoxGeometry(.16,.065,.09),shoe,[crank[0]+.04,crank[1]+.02,z]); foot.name='pedal-foot';
    const pedal=mesh(root,new THREE.BoxGeometry(.13,.025,.08),metal,[crank[0],crank[1]-.025,z]);
    const arm=segment(root,metal,.014,[crank[0],crank[1],z],[crank[0]+.14,crank[1],z]);
    const elbow:Point=[.33,1.24,side*.16], hand:Point=[.44,1.04,side*.18];
    segment(root,jersey,.047,[shoulder[0],shoulder[1],side*.13],elbow);
    segment(root,skin,.035,elbow,hand);
    mesh(root,new THREE.SphereGeometry(.04,10,8),dark,hand);
    return {h,thigh,shin,foot,pedal,arm,z};
  });
  function pose(distance:number,scale:number,_moving:boolean) {
    wheels.forEach(w=>{w.rotation.z=wheelAngle(distance,r,scale)});
    const phase=crankAngle(distance,scale);
    legs.forEach((leg,i)=>{
      const a=phase+i*Math.PI, x=crank[0]+.14*Math.cos(a), y=crank[1]+.14*Math.sin(a);
      const ankle:Point=[x,y+.035,leg.z];
      // Two-bone planar IK: choose the forward knee solution.
      const dx=x-leg.h[0], dy=ankle[1]-leg.h[1], len=Math.max(.001,Math.hypot(dx,dy));
      const upper=.39, lower=.39, along=Math.min(upper,Math.max(0,(upper*upper+len*len-lower*lower)/(2*len)));
      const bend=Math.sqrt(Math.max(0,upper*upper-along*along));
      const knee:Point=[leg.h[0]+dx/len*along-dy/len*bend,leg.h[1]+dy/len*along+dx/len*bend,leg.z];
      leg.thigh.set(leg.h,knee); leg.shin.set(knee,ankle);
      leg.foot.position.set(x+.04,y+.035,leg.z);
      leg.pedal.position.set(x,y-.005,leg.z);
      leg.arm.set([crank[0],crank[1],leg.z],[x,y,leg.z]);
    });
  }
  pose(0,1,false);
  return {root,pose};
}

// Loft polygonal cross-sections into a sculpted, low-profile body shell.
function loft(parent:THREE.Group, sections: number[][], mat:THREE.Material) {
  const positions:number[]=[];
  const rings=sections.map(([x,bottom,top,w])=>[[x,bottom,-w*.84],[x,bottom,w*.84],[x,bottom+(top-bottom)*.55,w],[x,top,w*.68],[x,top,-w*.68],[x,bottom+(top-bottom)*.55,-w]]);
  const triangle=(a:number[],b:number[],c:number[])=>positions.push(...a,...b,...c);
  for(let i=0;i<rings.length-1;i++) for(let j=0;j<6;j++){
    const k=(j+1)%6; triangle(rings[i][j],rings[i][k],rings[i+1][j]); triangle(rings[i][k],rings[i+1][k],rings[i+1][j]);
  }
  for(let j=1;j<5;j++){triangle(rings[0][0],rings[0][j+1],rings[0][j]);const last=rings[rings.length-1];triangle(last[0],last[j],last[j+1]);}
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();
  return mesh(parent,geo,mat);
}
export function createSportsCar() {
  const root=new THREE.Group();root.name='sports-car';
  const paint=material(0xc32836,.24,.48);paint.side=THREE.DoubleSide;
  const glass=material(0x182a38,.20,.35);glass.side=THREE.DoubleSide;
  const carbon=material(0x171b21,.55), tire=material(0x14171a,.92), rim=material(0xc2c6cc,.32,.65);
  const white=new THREE.MeshStandardMaterial({color:0xe9faff,emissive:0xaadcf0,emissiveIntensity:.6});
  const red=new THREE.MeshStandardMaterial({color:0xff2536,emissive:0xff1520,emissiveIntensity:.9});
  loft(root,[[-2.12,.27,.65,.80],[-1.78,.25,.89,.99],[-.85,.27,.94,1.02],[.65,.26,.82,.99],[1.57,.24,.70,.94],[2.15,.25,.49,.74]],paint);
  loft(root,[[-1.02,.83,.91,.73],[-.57,.85,1.23,.71],[.10,.83,1.28,.66],[.96,.77,.83,.58]],glass);
  loft(root,[[-.62,1.19,1.24,.54],[-.22,1.23,1.29,.55],[.14,1.21,1.25,.48]],paint);
  mesh(root,new THREE.BoxGeometry(.35,.12,1.55),carbon,[1.96,.25,0]);
  mesh(root,new THREE.BoxGeometry(.35,.16,1.5),carbon,[-1.98,.28,0]);
  for(const z of [-.85,.85]){
    mesh(root,new THREE.BoxGeometry(2.65,.12,.15),carbon,[0,.28,z]);
    mesh(root,new THREE.BoxGeometry(.42,.08,.15),white,[1.83,.56,z*.89]).rotation.y=-z*.2;
    mesh(root,new THREE.BoxGeometry(.075,.075,.50),red,[-2.10,.62,z*.65]);
    mesh(root,new THREE.BoxGeometry(.18,.10,.17),paint,[.35,.95,z*1.12]);
    mesh(root,new THREE.BoxGeometry(.08,.25,.09),carbon,[-1.72,.98,z*.65]);
    mesh(root,new THREE.CylinderGeometry(.077,.077,.14,12),rim,[-2.05,.32,z*.60]).rotation.z=Math.PI/2;
  }
  mesh(root,new THREE.BoxGeometry(.36,.08,1.83),carbon,[-1.77,1.11,0]);
  const wheels:THREE.Group[]=[];
  for(const x of [-1.32,1.35])for(const z of [-.93,.93]){
    const w=wheel(root,x,.36,z,.36,.22,tire,rim,6);
    const hub=mesh(w,new THREE.CylinderGeometry(.22,.22,.12,16),carbon);hub.rotation.x=Math.PI/2;
    // Colored radial spokes on the outward face make rotation visible.
    for(let i=0;i<5;i++){const a=i*Math.PI*2/5;segment(w,rim,.022,[0,0,Math.sign(z)*.115],[Math.cos(a)*.23,Math.sin(a)*.23,Math.sign(z)*.115]);}
    wheels.push(w);
  }
  function pose(distance:number,scale:number,_moving:boolean){wheels.forEach(w=>{w.rotation.z=wheelAngle(distance,.36,scale)});}
  return {root,pose};
}
