export type Coordinates = { latitude: number; longitude: number };
export type Place = {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  description: string | null;
  latitude: number;
  longitude: number;
  landmark_relevance: number;
  is_active: boolean;
};
export type Destination = {
  id: string;
  name: string;
  displayName?: string;
  displayLocality?: string;
  displayAddress?: string;
  latitude: number;
  longitude: number;
  source: 'bolchaal' | 'openstreetmap';
  category?: string;
  address?: string;
};
export type RouteStep = {
  index: number;
  instruction: string;
  distance: number;
  duration: number;
  name?: string;
  displayName?: string;
  type?: string;
  modifier?: string;
  maneuverLocation: Coordinates;
  bearingBefore?: number;
  bearingAfter?: number;
  distanceAlongRoute: number;
  durationAlongRoute: number;
  exit?: number;
};
export type RouteLandmark = {
  id: string;
  osmId?: string;
  osmType?: 'node' | 'way' | 'relation';
  name: string;
  displayName?: string;
  displayAliases?: string[];
  aliases: string[];
  category: string | null;
  latitude: number;
  longitude: number;
  source: string;
  distanceFromRoute: number;
  distanceAlongRoute: number;
  routeProgress: number;
  side: 'left' | 'right' | 'near route';
};
export type TravelMode = 'car' | 'walking' | 'cycling';
export type RouteResult = {
  travelMode?: TravelMode;
  routeId: string;
  distanceMeters: number;
  durationSeconds: number;
  geometry: Coordinates[];
  cumulativeDistances: number[];
  geometryLengthMeters: number;
  snappedStart: Coordinates;
  snappedDestination: Coordinates;
  steps: RouteStep[];
  landmarks: RouteLandmark[];
  landmarkStatus: 'available' | 'unavailable' | 'truncated';
  landmarkDiagnostics?: {
    supabaseFetched: number;
    backendReturned: number;
    pagesFetched: number;
    progressSegments: number[];
  };
  attribution: string;
};

export type AgentEvent = {
  event: 'text' | 'choice' | 'location' | 'retry' | 'restore' | 'navigation_start' | 'navigation_update' | 'navigation_stop' | 'navigation_complete' | 'travel_mode_change';
  travelMode?: TravelMode;
  text?: string;
  candidateId?: string;
  choiceSetId?: string;
  accuracy?: number;
  speed?: number;
  updateIntervalSeconds?: number;
};

export type AgentTurn = AgentEvent & {
  sessionId: string;
  timezone?: string;
  turnId: string;
  language: string;
  autoDetectLanguage?: boolean;
  coordinates?: Coordinates;
  personalPreferences?: Record<string, number>;
};

export type AgentResponse = {
  status: string;
  reply: string;
  speechSegments?: string[];
  landmarkDeadline?: number | null;
  navigationEvent?: 'maneuver_approaching' | 'checkpoint_next' | 'checkpoint_approaching' | 'arrived' | 'off_route' | 'rerouted' | 'reroute_failed' | 'location_unreliable' | null;
  journeyReachedLandmarkIds?: string[];
  journeyDistanceMeters?: number;
  language: string;
  choices: (Destination & { nearby?: { id: string; name: string; displayName?: string }[] })[];
  choiceSetId: string | null;
  destination: Destination | null;
  route: RouteResult | null;
  start: Coordinates | null;
  needsLocation: boolean;
  retryAvailable: boolean;
};
