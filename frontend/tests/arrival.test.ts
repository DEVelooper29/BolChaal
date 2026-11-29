import { describe, expect, it } from 'vitest';
import { arrivalMessage } from '@/lib/navigation/arrival';
import { createInitialNavigationState, navigationReducer } from '@/lib/navigation/RouteTracker';

describe('arrival', () => {
  it('uses a deterministic announcement for each enabled language', () => {
    expect(arrivalMessage('English').text).toContain('Destination reached');
    expect(arrivalMessage('Hindi').language).toBe('Hindi');
    expect(arrivalMessage('Kannada').language).toBe('Kannada');
    expect(arrivalMessage('unknown').language).toBe('English');
  });
  it('clears stale instructions and marks the journey complete', () => {
    const state = { ...createInitialNavigationState(), status: 'navigating' as const, remainingDistance: 20, distanceToNextManeuver: 20, distanceToNextLandmark: 10, estimatedRemainingDuration: 5 };
    expect(navigationReducer(state, { type: 'ARRIVE' })).toMatchObject({ status: 'arrived', routeProgress: 1, remainingDistance: 0, estimatedRemainingDuration: 0, nextManeuver: null, nextLandmark: null, distanceToNextManeuver: 0, distanceToNextLandmark: 0 });
  });
});
