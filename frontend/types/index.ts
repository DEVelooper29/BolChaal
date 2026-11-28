export type Coordinates = { latitude: number; longitude: number };
export type Landmark = {
  id: string;
  name: string;
  aliases: string[] | null;
  category: string | null;
  latitude: number;
  longitude: number;
  is_active: boolean;
};
export type Place = {
  id: string;
  name: string;
  description: string | null;
  latitude: number;
  longitude: number;
  landmark_id: string | null;
  landmark_relation: string | null;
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
  landmarkReference?: string;
};
export type RouteStep = {
  instruction: string;
  distance: number;
  duration: number;
  name?: string;
  type?: string;
};
export type RouteLandmark = { name: string; category: string | null; distanceAlongRoute: number; side: string };
