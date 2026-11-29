import { describe, expect, it } from 'vitest';
import { advanceLandmarkProgress, landmarkProgressSegments, selectLandmarksForMap } from '@/lib/navigation/landmarks';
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

describe('landmark completion progress', () => {
  it('detects a crossing including exact equality and multiple skipped points', () => {
    const passed = new Set<string>();
    const first = advanceLandmarkProgress(landmarks, 0, 25, passed);
    expect(first.crossed.map(item => item.id)).toEqual(['node:0']);
    first.crossed.forEach(item => passed.add(item.id));
    const next = advanceLandmarkProgress(landmarks, first.distance, 150, passed);
    expect(next.crossed.map(item => item.id)).toEqual(['node:1', 'node:2', 'node:3']);
  });

  it('ignores backward jitter, repeated fixes and already completed boundary points', () => {
    const passed = new Set(['node:0', 'node:1', 'node:2']);
    expect(advanceLandmarkProgress(landmarks, 100, 95, passed)).toEqual({ distance: 100, crossed: [] });
    expect(advanceLandmarkProgress(landmarks, 100, 100, passed).crossed).toEqual([]);
    expect(advanceLandmarkProgress(landmarks, 100, 150, passed).crossed.map(item => item.id)).toEqual(['node:3']);
  });

  it('allows a new navigation session to complete the same landmarks', () => {
    expect(advanceLandmarkProgress(landmarks, 0, 50, new Set()).crossed.map(item => item.id)).toEqual(['node:0', 'node:1']);
  });
});
