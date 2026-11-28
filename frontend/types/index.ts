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
