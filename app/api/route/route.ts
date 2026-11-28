import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { pointAlongRoute } from '@/lib/geo';
import { apiError, apiLog } from '@/lib/server-log';
import type { Coordinates, Landmark, RouteLandmark, RouteStep } from '@/types';

export const runtime = 'nodejs';

function instruction(step: any) {
  const type = step.maneuver?.type || 'continue';
  const modifier = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
  const road = step.name ? ` onto ${step.name}` : '';
  const map: Record<string, string> = {
    depart: 'Start', arrive: 'You have arrived', turn: `Turn${modifier}${road}`,
    'new name': `Continue${road}`, merge: `Merge${modifier}${road}`, 'on ramp': `Take the ramp${modifier}${road}`,
    'off ramp': `Take the exit${modifier}${road}`, fork: `Keep${modifier}${road}`,
    continue: `Continue${road}`, 'end of road': `At the end of the road, turn${modifier}`, roundabout: 'Enter the roundabout', 'roundabout turn': 'At the roundabout, take the exit'
  };
  return map[type] || `Continue${road}`;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  let body: { start?: Coordinates; destination?: Coordinates };
  try { body = await request.json(); } catch {
    apiError('route', 'invalid_json', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const start = body.start;
  const destination = body.destination;
  if (![start?.latitude, start?.longitude, destination?.latitude, destination?.longitude].every(Number.isFinite)) {
    apiError('route', 'invalid_coordinates', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Valid start and destination coordinates are required.' }, { status: 400 });
  }
  apiLog('route', 'request_started');
  const validStart = start as Coordinates;
  const validDestination = destination as Coordinates;
  const url = `https://router.project-osrm.org/route/v1/driving/${validStart.longitude},${validStart.latitude};${validDestination.longitude},${validDestination.latitude}?overview=full&geometries=geojson&steps=true`;
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!response?.ok) {
    apiError('route', 'osrm_failed', { status: response?.status, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Routing service is unavailable.' }, { status: 502 });
  }
  const data = await response.json().catch(() => null);
  if (!data || data.code !== 'Ok' || !data.routes?.length) {
    apiError('route', 'no_route', { osrmCode: data?.code || 'invalid_response', durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'No route found for this destination.' }, { status: 404 });
  }
  const route = data.routes[0];
  const coordinates: Coordinates[] = route.geometry.coordinates.map(([lon, lat]: number[]) => ({ latitude: lat, longitude: lon }));
  const steps: RouteStep[] = route.legs.flatMap((leg: any) => leg.steps.map((s: any) => ({
    instruction: instruction(s), distance: s.distance, duration: s.duration, name: s.name, type: s.maneuver?.type
  }))).filter((s: RouteStep) => s.distance > 1);

  let landmarks: RouteLandmark[] = [];
  if (supabase) {
    const { data: rows, error } = await supabase.from('landmarks').select('id,name,category,latitude,longitude,is_active').eq('is_active', true).limit(500);
    if (error) apiError('route', 'supabase_landmarks_failed', { durationMs: Date.now() - startedAt });
    landmarks = ((rows || []) as Landmark[]).map((l) => {
      const match = pointAlongRoute(coordinates, { latitude: l.latitude, longitude: l.longitude });
      return { name: l.name, category: l.category, distanceAlongRoute: match.distanceAlongRoute, side: 'near route', _distance: match.distanceFromRoute } as RouteLandmark & { _distance: number };
    }).filter((l: any) => l._distance <= 80).sort((a, b) => a.distanceAlongRoute - b.distanceAlongRoute).map(({ _distance, ...l }: any) => l);
  }
  apiLog('route', 'completed', { distanceMeters: Math.round(route.distance), durationSeconds: Math.round(route.duration), stepCount: steps.length, landmarkCount: landmarks.length, durationMs: Date.now() - startedAt });
  return NextResponse.json({
    distanceMeters: route.distance, durationSeconds: route.duration,
    geometry: coordinates, steps, landmarks,
    attribution: 'Routing by OSRM; map data © OpenStreetMap contributors.'
  });
}
