import { describe, expect, it } from 'vitest';
import { landmarkProgressSegments, selectLandmarksForMap } from '@/lib/navigation/landmarks';
import type { RouteLandmark } from '@/types';

const landmarks = Array.from({ length: 200 }, (_, index): RouteLandmark => ({
  id: `node:${index}`, osmId: String(index), osmType: 'node', name: `Landmark ${index}`,
  aliases: [], category: 'other', latitude: 12.9 + index / 10000,
  longitude: 77.7, source: 'openstreetmap', distanceFromRoute: 5,
  distanceAlongRoute: index * 50, routeProgress: index / 200, side: 'near route',
}));

describe('landmark map visibility', () => {
  it('keeps every backend landmark in route preview across all progress segments', () => {
    const visible = selectLandmarksForMap(landmarks, { navigating: false, travelledDistance: 0 });
    expect(visible).toHaveLength(200);
    expect(landmarkProgressSegments(visible)).toEqual([20, 20, 20, 20, 20, 20, 20, 20, 20, 20]);
  });

  it('caps active navigation markers while prioritizing upcoming and nearby landmarks', () => {
    const visible = selectLandmarksForMap(landmarks, { navigating: true, travelledDistance: 5000, maxNavigationMarkers: 40 });
    expect(visible).toHaveLength(40);
    expect(visible[0].distanceAlongRoute).toBeGreaterThanOrEqual(5000);
    expect(visible.every(item => item.distanceAlongRoute >= 3000)).toBe(true);
  });
});
