import type { LocationUpdate } from '@/lib/location/LocationProvider';
import type { NavigationState } from './types';
import type { RouteResult } from '@/types';
import { nearestPointOnRoute } from './geo';

export function createInitialNavigationState(): NavigationState {
  return { activeRoute: null, currentLocation: null, status: 'idle', providerMode: 'simulation', currentHeading: null, currentSpeed: null, distanceTravelled: 0, remainingDistance: 0, estimatedRemainingDuration: 0, routeProgress: 0, simulationMultiplier: 1, locationAccuracy: null, distanceFromRoute: 0, nextManeuver: null, distanceToNextManeuver: 0, nextLandmark: null, distanceToNextLandmark: 0, error: null };
}

export function trackRouteLocation(route: RouteResult, location: LocationUpdate) {
  const projection = nearestPointOnRoute(location, route.geometry, route.cumulativeDistances);
  const total = Math.max(0, route.geometryLengthMeters);
  const distanceTravelled = Math.max(0, Math.min(total, projection.distanceAlongRoute));
  const remainingDistance = Math.max(0, total - distanceTravelled);
  const routeProgress = total > 0 ? distanceTravelled / total : 1;
  const estimatedRemainingDuration = route.durationSeconds * (1 - routeProgress);
  const nextManeuver = route.steps.find(step => step.distanceAlongRoute > distanceTravelled + 2) ?? route.steps.at(-1) ?? null;
  const nextLandmark = route.landmarks.find(landmark => landmark.distanceAlongRoute > distanceTravelled + 2) ?? null;
  return { distanceTravelled, remainingDistance, routeProgress, estimatedRemainingDuration, distanceFromRoute: projection.distanceFromRoute, nextManeuver, distanceToNextManeuver: nextManeuver ? Math.max(0, nextManeuver.distanceAlongRoute - distanceTravelled) : 0, nextLandmark, distanceToNextLandmark: nextLandmark ? Math.max(0, nextLandmark.distanceAlongRoute - distanceTravelled) : 0 };
}

type NavigationAction =
  | { type: 'SET_ROUTE'; route: RouteResult | null }
  | { type: 'REPLACE_ROUTE'; route: RouteResult }
  | { type: 'SET_MODE'; mode: NavigationState['providerMode'] }
  | { type: 'SET_MULTIPLIER'; multiplier: number }
  | { type: 'LOCATION'; location: LocationUpdate }
  | { type: 'START' | 'PAUSE' | 'RESUME' | 'STOP' | 'ARRIVE' }
  | { type: 'ERROR'; message: string };

export function navigationReducer(state: NavigationState, action: NavigationAction): NavigationState {
  switch (action.type) {
    case 'SET_ROUTE': return action.route ? { ...createInitialNavigationState(), providerMode: state.providerMode, simulationMultiplier: state.simulationMultiplier, activeRoute: action.route, status: 'route_ready', remainingDistance: action.route.geometryLengthMeters, estimatedRemainingDuration: action.route.durationSeconds, nextManeuver: action.route.steps[0] ?? null, nextLandmark: action.route.landmarks[0] ?? null } : createInitialNavigationState();
    case 'REPLACE_ROUTE': {
      const next = navigationReducer(state, { type: 'SET_ROUTE', route: action.route });
      const active = state.status === 'navigating' || state.status === 'paused';
      if (!active) return next;
      return { ...next, status: state.status, currentLocation: state.currentLocation,
        currentHeading: state.currentHeading, currentSpeed: state.currentSpeed, locationAccuracy: state.locationAccuracy };
    }
    case 'SET_MODE': return { ...state, providerMode: action.mode };
    case 'SET_MULTIPLIER': return { ...state, simulationMultiplier: action.multiplier };
    case 'LOCATION': {
      if (!state.activeRoute || state.status === 'arrived') return state;
      const tracked = trackRouteLocation(state.activeRoute, action.location);
      const base = state.activeRoute.travelMode === 'walking' ? 20 : state.activeRoute.travelMode === 'cycling' ? 25 : 35;
      const frozen = action.location.accuracy > 40 || tracked.distanceFromRoute > Math.max(base, 1.5 * action.location.accuracy);
      return { ...state, ...(frozen ? { distanceFromRoute: tracked.distanceFromRoute } : tracked), currentLocation: action.location, currentHeading: action.location.heading, currentSpeed: action.location.speed, locationAccuracy: action.location.accuracy };
    }
    case 'START': return { ...state, status: 'navigating', error: null };
    case 'PAUSE': return { ...state, status: 'paused' };
    case 'RESUME': return { ...state, status: 'navigating' };
    case 'STOP': return { ...state, status: 'stopped' };
    case 'ARRIVE': return { ...state, status: 'arrived', routeProgress: 1, distanceTravelled: state.activeRoute?.geometryLengthMeters ?? state.distanceTravelled, remainingDistance: 0, estimatedRemainingDuration: 0, nextManeuver: null, distanceToNextManeuver: 0, nextLandmark: null, distanceToNextLandmark: 0 };
    case 'ERROR': return { ...state, status: 'error', error: action.message };
  }
}
