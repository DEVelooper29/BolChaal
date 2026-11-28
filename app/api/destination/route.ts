import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { apiError, apiLog } from '@/lib/server-log';
import type { Destination, Landmark, Place } from '@/types';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const query = request.nextUrl.searchParams.get('q')?.trim();
  const locality = request.nextUrl.searchParams.get('locality')?.trim() || 'Siddapura, Bengaluru';
  if (!query) {
    apiError('destination', 'query_missing', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Destination query is required.' }, { status: 400 });
  }
  apiLog('destination', 'request_started', { queryCharacters: query.length, localityCharacters: locality.length, supabaseConfigured: Boolean(supabase) });

  const localResults: Destination[] = [];
  if (supabase) {
    const [placesResult, landmarksResult] = await Promise.all([
      supabase.from('places').select('id,name,description,latitude,longitude,landmark_id,landmark_relation,is_active').eq('is_active', true).ilike('name', `%${query}%`).limit(8),
      supabase.from('landmarks').select('id,name,aliases,category,latitude,longitude,is_active').eq('is_active', true).ilike('name', `%${query}%`).limit(8)
    ]);
    if (placesResult.error || landmarksResult.error) {
      apiError('destination', 'supabase_search_failed', { durationMs: Date.now() - startedAt, placesError: Boolean(placesResult.error), landmarksError: Boolean(landmarksResult.error) });
      return NextResponse.json({ error: 'Supabase search failed. Check that the SQL schema has been applied.', details: placesResult.error?.message || landmarksResult.error?.message }, { status: 500 });
    }
    const places = (placesResult.data || []) as Place[];
    const landmarks = (landmarksResult.data || []) as Landmark[];
    for (const p of places) {
      let landmarkReference: string | undefined;
      if (p.landmark_id) {
        const { data, error } = await supabase.from('landmarks').select('name').eq('id', p.landmark_id).maybeSingle();
        if (error) apiError('destination', 'landmark_reference_lookup_failed', { durationMs: Date.now() - startedAt });
        if (data?.name) landmarkReference = `${p.landmark_relation || 'near'} ${data.name}`;
      }
      localResults.push({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude, source: 'bolchaal', address: p.description || undefined, landmarkReference });
    }
    for (const l of landmarks) localResults.push({ id: l.id, name: l.name, latitude: l.latitude, longitude: l.longitude, source: 'bolchaal', category: l.category || undefined });
  } else if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    apiError('destination', 'supabase_client_unavailable', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Supabase client could not be initialized. Check environment variables.' }, { status: 500 });
  }

  if (localResults.length) {
    apiLog('destination', 'completed', { source: 'bolchaal', resultCount: localResults.length, durationMs: Date.now() - startedAt });
    return NextResponse.json({ results: localResults, source: 'bolchaal' });
  }

  // Public Nominatim is a prototype fallback, not a high-volume production geocoder.
  const params = new URLSearchParams({ q: `${query}, ${locality}, India`, format: 'jsonv2', addressdetails: '1', limit: '5', countrycodes: 'in' });
  apiLog('destination', 'nominatim_fallback_started', { durationMs: Date.now() - startedAt });
  const osm = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': process.env.NOMINATIM_USER_AGENT || 'BolChaalPrototype/0.1 (replace-contact@example.com)', 'Accept-Language': 'en' },
    cache: 'no-store'
  }).catch(() => null);
  if (!osm?.ok) {
    apiError('destination', 'nominatim_failed', { status: osm?.status, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'External place search is temporarily unavailable.' }, { status: 502 });
  }
  const rows = await osm.json().catch(() => null);
  if (!Array.isArray(rows)) {
    apiError('destination', 'nominatim_invalid_response', { status: osm.status, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'External place search returned an invalid response.' }, { status: 502 });
  }
  const results: Destination[] = rows.map((r: any) => ({
    id: `osm-${r.place_id}`, name: r.name || r.display_name?.split(',')[0] || query,
    latitude: Number(r.lat), longitude: Number(r.lon), source: 'openstreetmap',
    category: r.type, address: r.display_name
  }));
  apiLog('destination', 'completed', { source: 'openstreetmap', resultCount: results.length, durationMs: Date.now() - startedAt });
  return NextResponse.json({ results, source: 'openstreetmap' });
}
