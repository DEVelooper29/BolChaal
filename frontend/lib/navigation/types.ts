import type { LocationUpdate } from '@/lib/location/LocationProvider';
import type { RouteLandmark, RouteResult, RouteStep } from '@/types';

export type NavigationStatus = 'idle' | 'route_ready' | 'navigating' | 'paused' | 'stopped' | 'arrived' | 'error';
export type LocationProviderMode = 'simulation' | 'gps';
export type NavigationEventType = 'NAVIGATION_STARTED' | 'NAVIGATION_PAUSED' | 'NAVIGATION_RESUMED' | 'LOCATION_UPDATED' | 'NAVIGATION_STOPPED' | 'DESTINATION_REACHED';
export type NavigationEvent = { type: NavigationEventType; timestamp: number; location?: LocationUpdate };

export interface NavigationState {
  activeRoute: RouteResult | null;
  currentLocation: LocationUpdate | null;
  status: NavigationStatus;
  providerMode: LocationProviderMode;
  currentHeading: number | null;
  currentSpeed: number | null;
  distanceTravelled: number;
  remainingDistance: number;
  estimatedRemainingDuration: number;
  routeProgress: number;
  simulationMultiplier: number;
  locationAccuracy: number | null;
  distanceFromRoute: number;
  nextManeuver: RouteStep | null;
  distanceToNextManeuver: number;
  nextLandmark: RouteLandmark | null;
  distanceToNextLandmark: number;
  error: string | null;
}
