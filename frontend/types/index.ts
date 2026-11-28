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
  latitude: number;
  longitude: number;
  source: 'bolchaal' | 'openstreetmap';
  category?: string;
  address?: string;
};
export type RouteStep = {
  instruction: string;
  distance: number;
  duration: number;
  name?: string;
  type?: string;
};
export type RouteLandmark = {
  name: string;
  category: string | null;
  distanceAlongRoute: number;
  side: string;
};

export type RouteResult = {
  distanceMeters: number;
  durationSeconds: number;
  geometry: Coordinates[];
  steps: RouteStep[];
  landmarks: { id: string; name: string; distanceAlongRoute: number }[];
  attribution: string;
};

export type AgentEvent = {
  event: 'text' | 'choice' | 'location' | 'retry' | 'restore';
  text?: string;
  candidateId?: string;
  choiceSetId?: string;
};

export type AgentTurn = AgentEvent & {
  sessionId: string;
  turnId: string;
  language: string;
  coordinates?: Coordinates;
};

export type AgentResponse = {
  status: string;
  reply: string;
  language: string;
  choices: (Destination & { nearby?: { id: string; name: string }[] })[];
  choiceSetId: string | null;
  destination: Destination | null;
  route: RouteResult | null;
  start: Coordinates | null;
  needsLocation: boolean;
  retryAvailable: boolean;
};
