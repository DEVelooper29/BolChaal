import { describe, expect, it, vi } from 'vitest';
import { GPSLocationProvider } from '@/lib/location/GPSLocationProvider';

describe('GPSLocationProvider', () => {
  it('normalizes browser readings and clears the watch', () => {
    let success!: PositionCallback;
    const clearWatch = vi.fn();
    const geolocation = { watchPosition: vi.fn((s: PositionCallback) => { success = s; return 7; }), clearWatch } as unknown as Geolocation;
    const provider = new GPSLocationProvider({ geolocation });
    const updates: unknown[] = [];
    provider.subscribe(update => updates.push(update)); provider.start();
    success({ coords: { latitude: 1, longitude: 2, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: 99 } as GeolocationPosition);
    expect(updates).toEqual([{ latitude: 1, longitude: 2, accuracy: 8, heading: null, speed: null, timestamp: 99 }]);
    provider.stop(); expect(clearWatch).toHaveBeenCalledWith(7);
  });
});
