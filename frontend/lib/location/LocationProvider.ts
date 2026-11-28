export interface LocationUpdate {
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  accuracy: number;
  timestamp: number;
}

export type LocationErrorCode = 'permission_denied' | 'unavailable' | 'timeout' | 'unsupported' | 'unknown';
export type LocationError = { code: LocationErrorCode; message: string; original?: unknown };
export type LocationTelemetry = { trueDistance: number; trueLocation: { latitude: number; longitude: number }; deviationMeters: number };
export type LocationListener = (update: LocationUpdate, telemetry: LocationTelemetry) => void;
export type LocationErrorListener = (error: LocationError) => void;

export interface LocationProvider {
  start(): void;
  stop(): void;
  subscribe(listener: LocationListener): () => void;
  subscribeToErrors(listener: LocationErrorListener): () => void;
}

export abstract class BaseLocationProvider implements LocationProvider {
  protected listeners = new Set<LocationListener>();
  protected errorListeners = new Set<LocationErrorListener>();
  abstract start(): void;
  abstract stop(): void;
  subscribe(listener: LocationListener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  subscribeToErrors(listener: LocationErrorListener) { this.errorListeners.add(listener); return () => this.errorListeners.delete(listener); }
  protected emit(update: LocationUpdate, telemetry: LocationTelemetry) { this.listeners.forEach(listener => listener(update, telemetry)); }
  protected emitError(error: LocationError) { this.errorListeners.forEach(listener => listener(error)); }
}
