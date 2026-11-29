import type { RouteLandmark } from '@/types';

export function landmarkProgressSegments(landmarks: RouteLandmark[]): number[] {
  const segments = Array.from({ length: 10 }, () => 0);
  for (const landmark of landmarks) {
    const progress = Math.max(0, Math.min(1, landmark.routeProgress));
    segments[Math.min(9, Math.floor(progress * 10))] += 1;
  }
  return segments;
}

export function selectLandmarksForMap(
  landmarks: RouteLandmark[],
  options: {
    navigating: boolean;
    travelledDistance: number;
    nearbyBehindMeters?: number;
    maxNavigationMarkers?: number;
  },
): RouteLandmark[] {
  if (!options.navigating) return landmarks;
  const nearbyBehindMeters = options.nearbyBehindMeters ?? 2_000;
  const maxMarkers = options.maxNavigationMarkers ?? 100;
  const upcoming = landmarks
    .filter(item => item.distanceAlongRoute >= options.travelledDistance)
    .sort((a, b) => a.distanceAlongRoute - b.distanceAlongRoute);
  const recentlyPassed = landmarks
    .filter(item => item.distanceAlongRoute < options.travelledDistance && item.distanceAlongRoute >= options.travelledDistance - nearbyBehindMeters)
    .sort((a, b) => b.distanceAlongRoute - a.distanceAlongRoute);
  return [...upcoming, ...recentlyPassed].slice(0, maxMarkers);
}

/** Route progress is monotonic for landmark completion, even if a GPS fix jitters backwards. */
export function advanceLandmarkProgress(
  landmarks: RouteLandmark[],
  previousDistance: number,
  travelledDistance: number,
  passedIds: ReadonlySet<string>,
): { distance: number; crossed: RouteLandmark[] } {
  const distance = Number.isFinite(travelledDistance) ? Math.max(previousDistance, travelledDistance) : previousDistance;
  if (distance <= previousDistance) return { distance, crossed: [] };
  const crossed = landmarks.filter(landmark =>
    !passedIds.has(landmark.id) &&
    landmark.distanceAlongRoute >= previousDistance &&
    landmark.distanceAlongRoute <= distance
  ).sort((a, b) => a.distanceAlongRoute - b.distanceAlongRoute);
  return { distance, crossed };
}
