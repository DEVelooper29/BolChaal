import { BaseLocationProvider } from './LocationProvider';

export class GPSLocationProvider extends BaseLocationProvider {
  private watchId: number | null = null;
  private readonly geolocation?: Geolocation;
  constructor(options: { geolocation?: Geolocation } = {}) { super(); this.geolocation = options.geolocation ?? (typeof navigator !== 'undefined' ? navigator.geolocation : undefined); }
  start() {
    if (this.watchId !== null) return;
    if (!this.geolocation) { this.emitError({ code: 'unsupported', message: 'Geolocation is not supported by this browser.' }); return; }
    this.watchId = this.geolocation.watchPosition(
      position => this.emit({ latitude: position.coords.latitude, longitude: position.coords.longitude, heading: position.coords.heading, speed: position.coords.speed, accuracy: position.coords.accuracy, timestamp: position.timestamp }, { trueDistance: 0, trueLocation: { latitude: position.coords.latitude, longitude: position.coords.longitude }, deviationMeters: 0 }),
      error => this.emitError({ code: error.code === 1 ? 'permission_denied' : error.code === 2 ? 'unavailable' : error.code === 3 ? 'timeout' : 'unknown', message: error.message || 'Unable to read your location.', original: error }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 1_000 },
    );
  }
  stop() { if (this.watchId !== null && this.geolocation) this.geolocation.clearWatch(this.watchId); this.watchId = null; }
}
