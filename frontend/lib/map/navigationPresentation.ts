import type { Coordinates } from '@/types';
import type { NavigationAvatar } from './navigationAvatars';
import type { NavigationStatus } from '@/lib/navigation/types';
import {
  advancePresentationDistance,
  dampAngle,
  dampNumber,
  samplePresentationPose,
  type PresentationPose,
} from '@/lib/navigation/presentation';

export type ChaseCameraState = 'preview' | 'transitioning' | 'following' | 'exploring' | 'recentering';

export type ChaseTuning = {
  pitch: number;
  zoom: number;
  screenY: number;
  cameraLookaheadMeters: number;
  bearingLookaheadMeters: number;
  headingSmoothing: number;
  cameraSmoothing: number;
  transitionDurationMs: number;
};

export const DEFAULT_CHASE_TUNING: ChaseTuning = {
  pitch: 70,
  zoom: 18.5,
  screenY: 0.73,
  cameraLookaheadMeters: 35,
  bearingLookaheadMeters: 18,
  headingSmoothing: 14,
  cameraSmoothing: 8,
  transitionDurationMs: 1400,
};

export const PEDESTRIAN_CHASE_PITCH = 62;
export const PEDESTRIAN_CHASE_ZOOM = 20;

// Walking uses a smaller real-world avatar and a distinctly more overhead chase angle; never mutate car/cycle tuning.
export function chaseTuningForAvatar(tuning: ChaseTuning, avatar: NavigationAvatar): ChaseTuning {
  return avatar === 'pedestrian' ? { ...tuning, pitch: PEDESTRIAN_CHASE_PITCH, zoom: PEDESTRIAN_CHASE_ZOOM, cameraLookaheadMeters: 0, bearingLookaheadMeters: 6 } : tuning;
}

// Shared by the native overview-to-chase transition and the frame controller.
export function chaseCameraTarget(geometry: Coordinates[], cumulativeDistances: number[], distance: number, tuning: ChaseTuning, viewportHeight: number, viewportWidth = Infinity, avatar: NavigationAvatar = 'car') {
  tuning = chaseTuningForAvatar(tuning, avatar);
  const pedestrian = avatar === 'pedestrian';
  const mobile = viewportWidth > 0 && viewportWidth < 1024;
  // On mobile, anchor the actual vehicle rather than an ahead-of-vehicle
  // coordinate. MapLibre places the camera center at the padded viewport center:
  // positive top/left padding moves that point down/right.
  const center = samplePresentationPose(geometry, cumulativeDistances, distance + (mobile || pedestrian ? 0 : tuning.cameraLookaheadMeters)).coordinate;
  const bearing = samplePresentationPose(geometry, cumulativeDistances, distance + tuning.bearingLookaheadMeters).heading;
  return { center: [center.longitude, center.latitude] as [number, number], bearing, pitch: tuning.pitch, zoom: tuning.zoom,
    padding: mobile
      ? { top: Math.max(0, viewportHeight * 0.50), right: 0, bottom: 0, left: viewportWidth * 0.12 }
      : pedestrian ? { top: Math.max(0, viewportHeight * 0.46), right: 0, bottom: 0, left: 0 }
      : { top: 0, right: 0, bottom: Math.max(0, viewportHeight * (Math.min(0.9, Math.max(0.5, tuning.screenY)) * 2 - 1)), left: 0 } };
}

export type NavigationPresentationSnapshot = {
  geometry: Coordinates[];
  cumulativeDistances: number[];
  routeLength: number;
  authoritativeDistance: number;
  speedMps: number;
  multiplier: number;
  status: NavigationStatus;
};

export type PresentationDiagnostics = {
  fps: number;
  heading: number;
  position: Coordinates;
  distance: number;
  cameraState: ChaseCameraState;
};

type InteractionEvent = { originalEvent?: unknown };
type CameraMap = {
  jumpTo(options: { center: [number, number]; bearing: number; pitch: number; zoom: number; padding: { top: number; right: number; bottom: number; left: number } }): unknown;
  getContainer(): { clientWidth: number; clientHeight: number };
  getMinZoom(): number;
  getMaxZoom(): number;
  getMaxPitch(): number;
  getPitch?(): number;
  getZoom?(): number;
  on(name: string, listener: (event: InteractionEvent) => void): unknown;
  off(name: string, listener: (event: InteractionEvent) => void): unknown;
};

type ControllerOptions = {
  map: CameraMap;
  setVehiclePose(pose: PresentationPose): void;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  now?: () => number;
  reducedMotion?: boolean;
  initialFollowing?: boolean;
  onDiagnostics?: (diagnostics: PresentationDiagnostics) => void;
  onCameraStateChange?: (state: ChaseCameraState) => void;
};

const interactionEvents = ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart'];
const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
const smoothstep = (value: number) => value * value * (3 - 2 * value);

export class NavigationPresentationController {
  private readonly requestFrame: (callback: FrameRequestCallback) => number;
  private readonly cancelFrame: (id: number) => void;
  private readonly now: () => number;
  private readonly interaction = (event: InteractionEvent) => { if (event.originalEvent) this.explore(); };
  private snapshot: NavigationPresentationSnapshot | null = null;
  private tuning = DEFAULT_CHASE_TUNING;
  private avatar: NavigationAvatar = 'car';
  private frameId: number | null = null;
  private lastFrameTime = 0;
  private presentationDistance = 0;
  private heading: number | null = null;
  private cameraCenter: Coordinates | null = null;
  private cameraBearing: number | null = null;
  private cameraState: ChaseCameraState = 'preview';
  private transitionStartedAt = 0;
  private transitionPitch = 0;
  private transitionZoom = 16;
  private destroyed = false;
  private framesSinceDiagnostic = 0;
  private lastDiagnosticTime = 0;

  constructor(private readonly options: ControllerOptions) {
    this.requestFrame = options.requestFrame ?? globalThis.requestAnimationFrame.bind(globalThis);
    this.cancelFrame = options.cancelFrame ?? globalThis.cancelAnimationFrame.bind(globalThis);
    this.now = options.now ?? (() => performance.now());
    if (options.initialFollowing) this.cameraState = 'following';
    interactionEvents.forEach(name => options.map.on(name, this.interaction));
  }

  updateSnapshot(snapshot: NavigationPresentationSnapshot) {
    const previous = this.snapshot;
    this.snapshot = snapshot;
    const correctionThreshold = Math.max(5, snapshot.speedMps * snapshot.multiplier * 2);
    if (!previous || snapshot.authoritativeDistance < this.presentationDistance || Math.abs(snapshot.authoritativeDistance - this.presentationDistance) > correctionThreshold) {
      this.presentationDistance = clamp(snapshot.authoritativeDistance, 0, snapshot.routeLength);
    }
    if (snapshot.status === 'navigating') {
      if (this.cameraState === 'preview') this.beginTransition();
      this.startFrame();
    } else {
      this.stopFrame();
      this.presentationDistance = clamp(snapshot.authoritativeDistance, 0, snapshot.routeLength);
      this.heading = null;
      this.cameraCenter = null;
      this.cameraBearing = null;
      this.renderPose(0);
    }
  }

  updateTuning(tuning: ChaseTuning, avatar: NavigationAvatar = 'car') {
    const profileChanged = (this.avatar === 'pedestrian') !== (avatar === 'pedestrian');
    const previous = this.tuning;
    this.avatar = avatar;
    this.tuning = chaseTuningForAvatar(tuning, avatar);
    if (profileChanged && this.snapshot?.status === 'navigating' && this.cameraState !== 'exploring' && !this.options.reducedMotion) {
      this.transitionPitch = this.options.map.getPitch?.() ?? previous.pitch;
      this.transitionZoom = this.options.map.getZoom?.() ?? previous.zoom;
      this.transitionStartedAt = this.now();
      this.setCameraState('transitioning');
      this.startFrame();
    }
    if (this.snapshot) this.renderPose(0);
  }

  explore() {
    if (this.cameraState === 'exploring') return;
    this.setCameraState('exploring');
  }

  recenter() {
    if (!this.snapshot) return;
    this.setCameraState(this.options.reducedMotion ? 'following' : 'recentering');
    this.transitionStartedAt = this.now();
    this.transitionPitch = this.options.map.getPitch?.() ?? this.tuning.pitch;
    this.transitionZoom = this.options.map.getZoom?.() ?? this.tuning.zoom;
    this.startFrame();
  }

  getCameraState() { return this.cameraState; }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopFrame();
    interactionEvents.forEach(name => this.options.map.off(name, this.interaction));
  }

  private beginTransition() {
    this.setCameraState(this.options.reducedMotion ? 'following' : 'transitioning');
    this.transitionStartedAt = this.now();
    this.transitionPitch = this.options.map.getPitch?.() ?? 0;
    this.transitionZoom = this.options.map.getZoom?.() ?? 16;
  }

  private startFrame() {
    if (this.destroyed || this.frameId !== null) return;
    this.lastFrameTime = this.now();
    this.lastDiagnosticTime ||= this.lastFrameTime;
    this.frameId = this.requestFrame(this.frame);
  }

  private stopFrame() {
    if (this.frameId !== null) this.cancelFrame(this.frameId);
    this.frameId = null;
  }

  private readonly frame = (time: number) => {
    this.frameId = null;
    if (this.destroyed || !this.snapshot || this.snapshot.status !== 'navigating') return;
    const elapsed = clamp((time - this.lastFrameTime) / 1000, 0, 1);
    this.lastFrameTime = time;
    const extrapolation = Math.max(2, this.snapshot.speedMps * this.snapshot.multiplier * 1.25);
    this.presentationDistance = advancePresentationDistance(
      this.presentationDistance,
      this.snapshot.speedMps,
      this.snapshot.multiplier,
      elapsed,
      this.snapshot.authoritativeDistance + extrapolation,
      this.snapshot.routeLength,
    );
    this.renderPose(elapsed);
    if (this.presentationDistance < this.snapshot.routeLength || this.cameraState === 'recentering' || this.cameraState === 'transitioning') this.startFrame();
  };

  private renderPose(elapsed: number) {
    const snapshot = this.snapshot;
    if (!snapshot?.geometry.length) return;
    const targetPose = samplePresentationPose(snapshot.geometry, snapshot.cumulativeDistances, this.presentationDistance);
    this.heading = this.heading === null || this.options.reducedMotion
      ? targetPose.heading
      : dampAngle(this.heading, targetPose.heading, this.tuning.headingSmoothing, elapsed);
    const pose = { ...targetPose, heading: this.heading };
    this.options.setVehiclePose(pose);

    if (this.cameraState !== 'exploring') this.updateCamera(pose, elapsed);
    this.publishDiagnostics(pose);
  }

  private updateCamera(pose: PresentationPose, elapsed: number) {
    const snapshot = this.snapshot!;
    const { clientWidth, clientHeight } = this.options.map.getContainer();
    const mobile = clientWidth > 0 && clientWidth < 1024;
    const target = chaseCameraTarget(snapshot.geometry, snapshot.cumulativeDistances, pose.distance, this.tuning, clientHeight, clientWidth, this.avatar);
    const centerTarget = { coordinate: { longitude: target.center[0], latitude: target.center[1] } };
    const bearingTarget = target.bearing;
    const smoothing = this.cameraState === 'recentering' ? this.tuning.cameraSmoothing * 1.5 : this.tuning.cameraSmoothing;
    if (mobile || this.avatar === 'pedestrian' || !this.cameraCenter || this.options.reducedMotion) this.cameraCenter = centerTarget.coordinate;
    else this.cameraCenter = {
      latitude: dampNumber(this.cameraCenter.latitude, centerTarget.coordinate.latitude, smoothing, elapsed),
      longitude: dampNumber(this.cameraCenter.longitude, centerTarget.coordinate.longitude, smoothing, elapsed),
    };
    this.cameraBearing = this.cameraBearing === null || this.options.reducedMotion
      ? bearingTarget
      : dampAngle(this.cameraBearing, bearingTarget, smoothing, elapsed);

    let pitch = this.tuning.pitch;
    let zoom = this.tuning.zoom;
    if (this.cameraState === 'transitioning' || this.cameraState === 'recentering') {
      const duration = Math.max(1, this.tuning.transitionDurationMs);
      const progress = this.options.reducedMotion ? 1 : clamp((this.now() - this.transitionStartedAt) / duration, 0, 1);
      const eased = smoothstep(progress);
      pitch = this.transitionPitch + (this.tuning.pitch - this.transitionPitch) * eased;
      zoom = this.transitionZoom + (this.tuning.zoom - this.transitionZoom) * eased;
      if (progress >= 1) this.setCameraState('following');
    }

     this.options.map.jumpTo({
      center: [this.cameraCenter.longitude, this.cameraCenter.latitude],
      bearing: this.cameraBearing,
      pitch: clamp(pitch, 0, this.options.map.getMaxPitch()),
      zoom: clamp(zoom, this.options.map.getMinZoom(), this.options.map.getMaxZoom()),
      padding: target.padding,
    });
  }

  private publishDiagnostics(pose: PresentationPose) {
    if (!this.options.onDiagnostics) return;
    this.framesSinceDiagnostic += 1;
    const time = this.now();
    const elapsed = time - this.lastDiagnosticTime;
    if (elapsed < 250) return;
    this.options.onDiagnostics({
      fps: elapsed > 0 ? this.framesSinceDiagnostic * 1000 / elapsed : 0,
      heading: pose.heading,
      position: pose.coordinate,
      distance: pose.distance,
      cameraState: this.cameraState,
    });
    this.framesSinceDiagnostic = 0;
    this.lastDiagnosticTime = time;
  }

  private setCameraState(state: ChaseCameraState) {
    if (this.cameraState === state) return;
    this.cameraState = state;
    this.options.onCameraStateChange?.(state);
  }
}
