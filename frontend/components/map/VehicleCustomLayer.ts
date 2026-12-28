import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Coordinates } from '@/types';
import { disposeObject3D } from '@/lib/map/disposeThree';
import { createVehicleTransform, type VehicleTuning } from '@/lib/map/vehicleTransform';
import { createPedestrian } from '@/lib/map/pedestrian';
import { avatarRenderTuning, createCyclist, createSportsCar, type NavigationAvatar } from '@/lib/map/navigationAvatars';
export type { NavigationAvatar } from '@/lib/map/navigationAvatars';
export type VehicleLayerStatus = 'loading' | 'ready' | 'fallback';

type SharedRenderer = Pick<THREE.WebGLRenderer, 'autoClear' | 'render' | 'resetState' | 'dispose'> & Partial<Pick<THREE.WebGLRenderer, 'shadowMap'>>;
type RendererFactory = (parameters: THREE.WebGLRendererParameters) => SharedRenderer;
type ModelLoader = (url: string, signal: AbortSignal) => Promise<THREE.Object3D>;

type VehicleCustomLayerOptions = {
  location: Coordinates;
  heading: number | null | undefined;
  tuning: VehicleTuning;
  modelUrl?: string;
  avatar?: NavigationAvatar;
  onStatusChange?: (status: VehicleLayerStatus) => void;
  onFailure?: (error: Error) => void;
  rendererFactory?: RendererFactory;
  loadModel?: ModelLoader;
};

const defaultRendererFactory: RendererFactory = parameters => new THREE.WebGLRenderer(parameters);

async function defaultModelLoader(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Vehicle model request failed with HTTP ${response.status}.`);
  const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), url.slice(0, url.lastIndexOf('/') + 1));
  return gltf.scene;
}

function createLoadingVehicle() {
  const group = new THREE.Group();
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x14b87a, roughness: 0.45, metalness: 0.2 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x14211d, roughness: 0.7 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.65, 1.8), bodyMaterial);
  body.position.y = 0.65;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.65, 1.5), darkMaterial);
  cabin.position.set(-0.2, 1.25, 0);
  group.add(body, cabin);
  for (const x of [-1.25, 1.25]) for (const z of [-0.92, 0.92]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.25, 12), darkMaterial);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(x, 0.4, z);
    group.add(wheel);
  }
  return group;
}

function normalizeModel(model: THREE.Object3D) {
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.add(new THREE.Vector3(-center.x, -bounds.min.y, -center.z));
  model.updateMatrixWorld(true);
}

export class VehicleCustomLayer implements CustomLayerInterface {
  readonly id = 'bolchaal-3d-vehicle';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly vehicleRoot = new THREE.Group();
  private readonly loadingVehicle: THREE.Group;
  private readonly animatedAvatar: ReturnType<typeof createPedestrian> | null;
  private readonly abortController = new AbortController();
  private renderer: SharedRenderer | null = null;
  private map: MapLibreMap | null = null;
  private active = false;
  private visible = true;
  private status: VehicleLayerStatus = 'loading';
  private location: Coordinates;
  private heading: number | null | undefined;
  private tuning: VehicleTuning;

  constructor(private readonly options: VehicleCustomLayerOptions) {
    this.location = options.location;
    this.heading = options.heading;
    this.tuning = options.tuning;
    this.animatedAvatar = options.avatar === 'pedestrian' ? createPedestrian() : options.avatar === 'cyclist' ? createCyclist() : options.avatar === 'sports-car' ? createSportsCar() : null;
    this.loadingVehicle = this.animatedAvatar?.root ?? createLoadingVehicle();
    this.vehicleRoot.add(this.loadingVehicle);
    this.scene.add(this.vehicleRoot);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x355247, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.8);
    sun.position.set(-20, 35, 25);
    sun.castShadow = true;
    sun.shadow.mapSize.set(512,512);
    Object.assign(sun.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.5,far:65});
    sun.shadow.normalBias=.025;
    this.scene.add(sun);
    this.markShadowCasters(this.loadingVehicle);
    // A transparent receiver adds only the avatar's contact shadow to the map.
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.ShadowMaterial({opacity:.28,depthWrite:false}));
    ground.rotation.x=-Math.PI/2;
    ground.position.y=.015;
    ground.receiveShadow=true;
    this.scene.add(ground);
  }

  getStatus() { return this.status; }

  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.map?.triggerRepaint();
  }

  update(location: Coordinates, heading: number | null | undefined, tuning: VehicleTuning, gait?: { distance: number; moving: boolean }) {
    this.location = location;
    this.heading = heading;
    this.tuning = tuning;
    if (this.animatedAvatar && gait) this.animatedAvatar.pose(gait.distance, avatarRenderTuning(this.options.avatar ?? 'car', tuning).modelScale, gait.moving);
    this.map?.triggerRepaint();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext) {
    this.map = map;
    this.active = true;
    try {
      this.renderer = (this.options.rendererFactory ?? defaultRendererFactory)({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      this.renderer.autoClear = false;
      if(this.renderer.shadowMap){
        this.renderer.shadowMap.enabled=true;
        this.renderer.shadowMap.type=THREE.PCFShadowMap;
      }
    } catch (cause) {
      this.fail(cause);
      return;
    }
    if (this.animatedAvatar) {
      this.setStatus('ready');
      this.map?.triggerRepaint();
      return;
    }
    this.setStatus('loading');
    void (this.options.loadModel ?? defaultModelLoader)(
      this.options.modelUrl ?? '/models/vehicle/low-poly-city-car.glb',
      this.abortController.signal,
    ).then(model => {
      if (!this.active) { disposeObject3D(model); return; }
      normalizeModel(model);
      this.markShadowCasters(model);
      this.vehicleRoot.remove(this.loadingVehicle);
      disposeObject3D(this.loadingVehicle);
      this.vehicleRoot.add(model);
      this.setStatus('ready');
      this.map?.triggerRepaint();
    }).catch(cause => {
      if (this.abortController.signal.aborted) return;
      this.fail(cause);
    });
  }

  render(_gl: WebGL2RenderingContext, input: CustomRenderMethodInput) {
    if (!this.visible || !this.renderer || this.status === 'fallback') return;
    const transform = createVehicleTransform(this.location, this.heading, avatarRenderTuning(this.options.avatar ?? 'car', this.tuning));
    const local = new THREE.Matrix4()
      .makeTranslation(transform.mercator.x, transform.mercator.y, transform.mercator.z)
      .multiply(new THREE.Matrix4().makeRotationZ(transform.rotationZRadians))
      .multiply(new THREE.Matrix4().makeRotationX(transform.rotationXRadians))
      .scale(new THREE.Vector3(transform.modelScale, -transform.modelScale, transform.modelScale));
    this.camera.projectionMatrix.fromArray(input.defaultProjectionData.mainMatrix).multiply(local);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    this.renderer.resetState();
  }

  onRemove() {
    this.active = false;
    this.abortController.abort();
    this.scene.traverse(object=>{if(object instanceof THREE.DirectionalLight)object.shadow.dispose();});
    disposeObject3D(this.scene);
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }

  private markShadowCasters(root:THREE.Object3D){
    root.traverse(object=>{
      if(object instanceof THREE.Mesh){object.castShadow=true;object.receiveShadow=true;}
    });
  }

  private setStatus(status: VehicleLayerStatus) {
    this.status = status;
    this.options.onStatusChange?.(status);
  }

  private fail(cause: unknown) {
    const error = cause instanceof Error ? cause : new Error('The 3D vehicle could not be rendered.');
    this.setStatus('fallback');
    this.options.onFailure?.(error);
  }
}
