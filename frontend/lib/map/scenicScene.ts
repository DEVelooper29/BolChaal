import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export type ScenicVariant = 'language' | 'landmarks' | 'arrival';

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
}

const waterShader = {
  uniforms: { time: { value: 0 }, deep: { value: new THREE.Color('#327a79') }, shallow: { value: new THREE.Color('#92d6c3') } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform float time;
    uniform vec3 deep;
    uniform vec3 shallow;
    varying vec2 vUv;
    void main() {
      vec2 p = vUv * vec2(12.0, 7.0);
      float a = sin(p.x * 1.4 + p.y * 2.1 - time * 1.2);
      float b = cos(p.x * 2.4 - p.y * 1.6 + time * 0.9);
      float ripple = a * 0.5 + b * 0.5;
      float glint = pow(max(0.0, sin(p.x * 2.0 + p.y * 2.3 + ripple * 1.5 - time)), 12.0);
      float edge = smoothstep(0.0, 0.18, min(min(vUv.x, 1.0-vUv.x), min(vUv.y, 1.0-vUv.y)));
      vec3 col = mix(shallow, deep, edge * (0.62 + ripple * 0.18));
      gl_FragColor = vec4(col + glint * vec3(0.12, 0.20, 0.18), 1.0);
    }`,
};

const gradingShader = {
  uniforms: { tDiffuse: { value: null }, strength: { value: .22 } },
  vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float strength;
    varying vec2 vUv;
    void main(){
      vec4 src=texture2D(tDiffuse,vUv);
      vec3 c=src.rgb;
      float lum=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(lum),c,1.08);
      c=mix(c,c*vec3(1.06,1.03,.94)+vec3(.012,.018,.008),strength);
      gl_FragColor=vec4(max(c,vec3(0.0)),src.a);
    }`,
};

type Instance = { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotation?: number; tint?: THREE.Color };

function batch(scene: THREE.Scene, geometry: THREE.BufferGeometry, material: THREE.Material, items: Instance[], name: string) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.name = name;
  const dummy = new THREE.Object3D();
  items.forEach((item, i) => {
    dummy.position.set(item.x,item.y,item.z);
    dummy.scale.set(item.sx,item.sy,item.sz);
    dummy.rotation.set(0,item.rotation ?? 0,0);
    dummy.updateMatrix();
    mesh.setMatrixAt(i,dummy.matrix);
    if (item.tint) mesh.setColorAt(i,item.tint);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function roadStrip(curve: THREE.CatmullRomCurve3, width: number) {
  const positions: number[] = [], indices: number[] = [];
  for (let i=0;i<=100;i++) {
    const p=curve.getPointAt(i/100), t=curve.getTangentAt(i/100);
    const normal=new THREE.Vector3(-t.z,0,t.x).normalize().multiplyScalar(width/2);
    positions.push(p.x+normal.x,p.y,p.z+normal.z,p.x-normal.x,p.y,p.z-normal.z);
    if(i<100) { const n=i*2; indices.push(n,n+2,n+1,n+1,n+2,n+3); }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** An illustrative Bengaluru-inspired diorama, never a geographic map. */
export function createScenicScene(variant: ScenicVariant) {
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#d7e9d2');
  const random=seededRandom(variant==='language'?71:variant==='landmarks'?83:97);
  const pbr=(color: THREE.ColorRepresentation, roughness=.78, metalness=0) =>
    new THREE.MeshStandardMaterial({color,roughness,metalness});
  const box=(w:number,h:number,d:number,mat:THREE.Material,x:number,y:number,z:number) => {
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
    mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);return mesh;
  };
  box(36,.35,14,pbr('#a9cba2'),0,-.2,0);
  const road=new THREE.CatmullRomCurve3([
    new THREE.Vector3(-17,.035,2.4),new THREE.Vector3(-9,.035,1.6),
    new THREE.Vector3(-3,.035,3),new THREE.Vector3(4,.035,1.1),
    new THREE.Vector3(11,.035,2.5),new THREE.Vector3(17,.035,1.6),
  ]);
  const asphalt=new THREE.Mesh(roadStrip(road,1.35),new THREE.MeshStandardMaterial({color:'#465e59',roughness:.94,side:THREE.DoubleSide}));
  asphalt.receiveShadow=true;scene.add(asphalt);

  const route=new THREE.Mesh(new THREE.TubeGeometry(road,100,.035,6,false),
    new THREE.MeshStandardMaterial({color:'#8df1c2',emissive:'#42ffc2',emissiveIntensity:2.6,roughness:.4}));
  route.position.y=.065;scene.add(route);
  const trunks:Instance[]=[], crowns:Instance[]=[], buildings:Instance[]=[], windows:Instance[]=[], posts:Instance[]=[], lamps:Instance[]=[];
  for(let i=0;i<38;i++) {
    const x=-16+random()*32,z=-5.8+random()*2.2;
    const h=.7+random()*.9;
    trunks.push({x,y:h/2,z,sx:.14,sy:h,sz:.14});
    crowns.push({x,y:h+.35,z,sx:.52+random()*.45,sy:.55+random()*.3,sz:.55+random()*.35,tint:new THREE.Color().setHSL(.27+random()*.11,.30,.35+random()*.16)});
  }
  for(let i=0;i<13;i++) {
    const x=-15+i*2.35,z=-1.45-random()*1.0;
    // The lake is intentionally separate from the road and built structures.
    if(x>8)continue;
    const h=1.1+random()*2.5,w=1.05+random()*.5,d=1+random()*.4;
    buildings.push({x,y:h/2,z,sx:w,sy:h,sz:d,tint:new THREE.Color().setHSL(.10+random()*.10,.19,.57+random()*.18)});
    for(let floor=.36;floor<h-.15;floor+=.42) for(const dx of [-.27,.27])
      windows.push({x:x+dx,y:floor,z:z+d/2+.012,sx:.18,sy:.20,sz:.035});
  }
  for(let i=0;i<17;i++){
    const p=road.getPointAt((i+.5)/17), t=road.getTangentAt((i+.5)/17);
    const x=p.x+t.z*.96,z=p.z-t.x*.96;
    posts.push({x,y:.48,z,sx:.055,sy:.96,sz:.055});
    lamps.push({x,y:.98,z,sx:.19,sy:.12,sz:.19});
  }
  batch(scene,new THREE.CylinderGeometry(1,1,1,7),pbr('#78634b'),trunks,'tree-trunks');
  batch(scene,new THREE.IcosahedronGeometry(1,1),pbr('#ffffff'),crowns,'tree-canopies');
  batch(scene,new THREE.BoxGeometry(1,1,1),pbr('#ffffff'),buildings,'buildings');
  batch(scene,new THREE.BoxGeometry(1,1,1),pbr('#55746d',.28,.25),windows,'windows');
  batch(scene,new THREE.BoxGeometry(1,1,1),pbr('#4c625c',.4,.35),posts,'streetlight-posts');
  batch(scene,new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:'#fff0b5',emissive:'#ffdb87',emissiveIntensity:3.5}),lamps,'streetlight-bulbs');

  // Landmark geometry varies by onboarding step.
  const stone=pbr('#d5b990',.85), trim=pbr('#f0dcb6',.62);
  const lx=variant==='arrival'?6:-5;
  if(variant==='language'){
    box(2.4,1.8,1.6,stone,lx,.9,-.9);
    box(2.65,.16,1.85,trim,lx,1.82,-.9);
    const dome=new THREE.Mesh(new THREE.SphereGeometry(.85,20,12,0,Math.PI*2,0,Math.PI/2),trim);
    dome.position.set(lx,1.94,-.9);dome.castShadow=true;scene.add(dome);
  }else if(variant==='landmarks'){
    for(let i=0;i<4;i++)box(2.2-i*.42,.36,1.5-i*.27,i%2?trim:stone,lx,.18+i*.36,-.85);
  }else{
    box(.12,2.1,.12,pbr('#315a45',.45,.25),lx,1.05,-.65);
    box(.95,.55,.055,new THREE.MeshStandardMaterial({color:'#58ba85',emissive:'#31a96d',emissiveIntensity:1.8}),lx+.5,1.8,-.65);
  }
  const waterMaterial=new THREE.ShaderMaterial({
    uniforms:THREE.UniformsUtils.clone(waterShader.uniforms),
    vertexShader:waterShader.vertexShader,fragmentShader:waterShader.fragmentShader,
  });
  const water=new THREE.Mesh(new THREE.PlaneGeometry(6,3.2),waterMaterial);
  water.name='illustrative-lake';water.rotation.x=-Math.PI/2;water.position.set(12,.015,-1.65);scene.add(water);
  const count=54;
  const positions=new Float32Array(count*3);
  for(let i=0;i<count;i++){positions[i*3]=-16+random()*32;positions[i*3+1]=.35+random()*2.1;positions[i*3+2]=-5+random()*9;}
  const particleGeometry=new THREE.BufferGeometry();
  particleGeometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  const particles=new THREE.Points(particleGeometry,new THREE.PointsMaterial({color:'#eaffc3',size:.065,transparent:true,opacity:.72,depthWrite:false}));
  particles.name='ambient-particles';scene.add(particles);
  scene.add(new THREE.HemisphereLight('#f5ffea','#6a8973',2.0));
  const sun=new THREE.DirectionalLight('#fff1d3',2.8);
  sun.position.set(-7,13,8);sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-20,right:20,top:11,bottom:-11,near:.1,far:42});
  sun.shadow.normalBias=.035;sun.shadow.bias=-.00015;
  scene.add(sun);
  const camera=new THREE.OrthographicCamera(-15,15,5,-5,.1,90);
  camera.position.set(0,13,16);camera.lookAt(0,.65,0);
  return {scene,camera,waterMaterial,particles,sun};
}

export function disposeScenicScene(scene: THREE.Scene){
  const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();
  scene.traverse(object=>{
    if(object instanceof THREE.Mesh || object instanceof THREE.Points){
      geometries.add(object.geometry);
      for(const material of Array.isArray(object.material)?object.material:[object.material])materials.add(material);
      if(object instanceof THREE.InstancedMesh)object.dispose();
    }
    if(object instanceof THREE.DirectionalLight)object.shadow.dispose();
  });
  geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());
}

export function mountScenicScene(host: HTMLElement, variant: ScenicVariant, onReady:()=>void, onFailure:()=>void, reducedMotion:boolean) {
  const {scene,camera,waterMaterial,particles}=createScenicScene(variant);
  let renderer:THREE.WebGLRenderer|undefined, composer:EffectComposer|undefined;
  let renderPass:RenderPass|undefined,bloom:UnrealBloomPass|undefined,grade:ShaderPass|undefined,output:OutputPass|undefined;
  let observer:ResizeObserver|undefined,frame=0,disposed=false,visible=true,last=-Infinity;
  const cleanup=()=>{
    if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer?.disconnect();
    document.removeEventListener('visibilitychange',visibility);
    renderer?.domElement.removeEventListener('webglcontextlost',lost);
    output?.dispose();grade?.dispose();bloom?.dispose();renderPass?.dispose();composer?.dispose();
    disposeScenicScene(scene);renderer?.dispose();renderer?.domElement.remove();
  };
  function lost(event:Event){event.preventDefault();cleanup();onFailure();}
  function visibility(){visible=!document.hidden;}
  try{
    renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5));
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate=false;
    renderer.shadowMap.needsUpdate=true;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure=.95;
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.style.cssText='display:block;width:100%;height:100%;';
    renderer.domElement.setAttribute('aria-hidden','true');
    host.appendChild(renderer.domElement);
    composer=new EffectComposer(renderer);
    renderPass=new RenderPass(scene,camera);
    bloom=new UnrealBloomPass(new THREE.Vector2(1,1),.42,.48,1.0);
    grade=new ShaderPass(gradingShader);output=new OutputPass();
    composer.addPass(renderPass);composer.addPass(bloom);composer.addPass(grade);composer.addPass(output);
    const resize=()=>{
      if(disposed||!renderer||!composer)return;
      const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight),aspect=w/h;
      const vertical=Math.max(7.2,30/aspect);
      camera.left=-vertical*aspect/2;camera.right=vertical*aspect/2;camera.top=vertical/2;camera.bottom=-vertical/2;
      camera.updateProjectionMatrix();
      renderer.setSize(w,h,false);composer.setSize(w,h);
      composer.render();onReady();
    };
    renderer.domElement.addEventListener('webglcontextlost',lost);
    document.addEventListener('visibilitychange',visibility);visibility();
    resize();
    if(typeof ResizeObserver!=='undefined'){
      observer=new ResizeObserver(()=>{try{resize();}catch{cleanup();onFailure();}});observer.observe(host);
    }
    if(!reducedMotion){
      const animate=(now:number)=>{
        if(disposed)return;
        if(visible&&now-last>=1000/24){
          last=now;
          try{waterMaterial.uniforms.time.value=now*.001;particles.position.y=Math.sin(now*.0007)*.13;composer?.render();}
          catch{cleanup();onFailure();return;}
        }
        frame=requestAnimationFrame(animate);
      };
      frame=requestAnimationFrame(animate);
    }
    return cleanup;
  }catch(error){cleanup();throw error;}
}
