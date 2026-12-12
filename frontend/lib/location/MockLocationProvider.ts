import type { RouteResult } from '@/types';
import { applyOffsetMeters, initialBearing, locatePointAlongRoute } from '@/lib/navigation/geo';
import { BaseLocationProvider } from './LocationProvider';

type Status = 'stopped' | 'running' | 'paused' | 'arrived';
export type MockLocationOptions = { speedMps?: number; timeMultiplier?: number; updateIntervalMs?: number; noiseMeters?: number; seed?: number; now?: () => number };

export class MockLocationProvider extends BaseLocationProvider {
  private route: RouteResult; private speedMps: number; private timeMultiplier: number; private updateIntervalMs: number; private noiseMeters: number;
  private randomState: number; private now: () => number; private timer: ReturnType<typeof setInterval> | null = null; private lastTime = 0;
  private distance = 0; private status: Status = 'stopped'; private deviationMeters = 0;
  constructor(route: RouteResult, options: MockLocationOptions = {}) { super(); this.route = route; this.speedMps = options.speedMps ?? 30 / 3.6; this.timeMultiplier = options.timeMultiplier ?? 1; this.updateIntervalMs = options.updateIntervalMs ?? 1000; this.noiseMeters = options.noiseMeters ?? 0; this.randomState = options.seed ?? 1; this.now = options.now ?? (() => performance.now()); }
  getState() { return { distance: this.distance, status: this.status, speedMps: this.speedMps, timeMultiplier: this.timeMultiplier, deviationMeters: this.deviationMeters }; }
  start() { if (this.status === 'running') return; this.stopTimer(); this.distance = Math.min(this.distance, this.route.geometryLengthMeters); if (this.route.geometryLengthMeters <= 0) { this.status = 'arrived'; this.emitCurrent(); return; } this.status = 'running'; this.lastTime = this.now(); this.emitCurrent(); this.timer = setInterval(() => this.tick(), this.updateIntervalMs); }
  pause() { if (this.status !== 'running') return; this.advanceToNow(); this.status = 'paused'; this.stopTimer(); this.emitCurrent(); }
  resume() { if (this.status !== 'paused') return; this.status = 'running'; this.lastTime = this.now(); this.timer = setInterval(() => this.tick(), this.updateIntervalMs); }
  stop() { this.stopTimer(); if (this.status !== 'arrived') this.status = 'stopped'; }
  reset() { this.stopTimer(); this.distance = 0; this.deviationMeters = 0; this.status = 'stopped'; this.emitCurrent(); }
  seek(progress: number) { this.distance = Math.max(0, Math.min(1, progress)) * this.route.geometryLengthMeters; if (this.distance < this.route.geometryLengthMeters && this.status === 'arrived') this.status = 'stopped'; this.lastTime = this.now(); this.emitCurrent(); }
  replaceRoute(route: RouteResult, preservePlayback = false) {
    const previousStatus = this.status;
    if (route.travelMode !== this.route.travelMode) this.speedMps = route.travelMode === 'walking' ? 5 / 3.6 : route.travelMode === 'cycling' ? 15 / 3.6 : 30 / 3.6;
    this.stopTimer(); this.route = route; this.distance = 0; this.deviationMeters = 0;
    this.status = preservePlayback && previousStatus === 'paused' ? 'paused' : 'stopped';
    if (preservePlayback && previousStatus === 'running') this.start();
    else this.emitCurrent();
  }
  setSpeed(speedMps: number) { this.advanceToNow(); this.speedMps = Math.max(0, speedMps); this.emitCurrent(); }
  setTimeMultiplier(multiplier: number) { this.advanceToNow(); this.timeMultiplier = Math.max(0, multiplier); this.emitCurrent(); }
  setNoise(noiseMeters: number) { this.noiseMeters = Math.max(0, noiseMeters); this.emitCurrent(); }
  startDeviation(meters = 30) { this.deviationMeters = Math.max(0, meters); this.emitCurrent(); }
  returnToRoute() { this.deviationMeters = 0; this.emitCurrent(); }
  private stopTimer() { if (this.timer !== null) clearInterval(this.timer); this.timer = null; }
  private advanceToNow() { if (this.status !== 'running') return; const current = this.now(); const elapsedSeconds = Math.max(0, current - this.lastTime) / 1000; this.lastTime = current; this.distance = Math.min(this.route.geometryLengthMeters, this.distance + elapsedSeconds * this.speedMps * this.timeMultiplier); }
  private tick() { this.advanceToNow(); if (this.distance >= this.route.geometryLengthMeters && !this.deviationMeters) { this.status = 'arrived'; this.stopTimer(); } this.emitCurrent(); }
  private random() { this.randomState = (1664525 * this.randomState + 1013904223) >>> 0; return this.randomState / 0x100000000; }
  private emitCurrent() {
    if (!this.route.geometry.length) return;
    const located = locatePointAlongRoute(this.route.geometry, this.route.cumulativeDistances, this.distance);
    const trueLocation = located.coordinate;
    let observed = this.deviationMeters ? applyOffsetMeters(trueLocation, located.heading + 90, this.deviationMeters) : trueLocation;
    if (this.noiseMeters > 0) { const radius = Math.sqrt(this.random()) * this.noiseMeters; observed = applyOffsetMeters(observed, this.random() * 360, radius); }
    const heading = this.deviationMeters ? initialBearing(trueLocation, observed) : located.heading;
    this.emit({ ...observed, heading, speed: this.speedMps, accuracy: this.noiseMeters || 3, timestamp: Date.now() }, { trueDistance: this.distance, trueLocation, deviationMeters: this.deviationMeters });
  }
}
