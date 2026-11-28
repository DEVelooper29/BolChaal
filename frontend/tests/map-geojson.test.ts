import { describe, expect, it } from 'vitest';
import { accuracyCircle, lineString, toLngLat } from '@/lib/map/geojson';

describe('MapLibre GeoJSON adapters', () => {
  it('converts application latitude/longitude into GeoJSON longitude/latitude order', () => {
    const point = { latitude: 12.93315, longitude: 77.71495 };
    expect(toLngLat(point)).toEqual([77.71495, 12.93315]);
    expect(lineString([point]).geometry.coordinates).toEqual([[77.71495, 12.93315]]);
  });

  it('creates a closed accuracy polygon around the current position', () => {
    const feature = accuracyCircle({ latitude: 12.93315, longitude: 77.71495 }, 10, 8);
    expect(feature.geometry.coordinates[0]).toHaveLength(9);
    expect(feature.geometry.coordinates[0][0]).toEqual(feature.geometry.coordinates[0][8]);
  });
});
