import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import type { Destination, Landmark, Place } from '@/types';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('q')?.trim();
  const locality = request.nextUrl.searchParams.get('locality')?.trim() || 'Siddapura, Bengaluru';
  if (!query) return NextResponse.json({ error: 'Destination query is required.' }, { status: 400 });

  const localResults: Destination[] = [];
  if (supabase) {
    const [placesResult, landmarksResult] = await Promise.all([
      supabase.from('places').select('id,name,description,latitude,longitude,landmark_id,landmark_relation,is_active').eq('is_active', true).ilike('name', `%${query}%`).limit(8),
      supabase.from('landmarks').select('id,name,aliases,category,latitude,longitude,is_active').eq('is_active', true).ilike('name', `%${query}%`).limit(8)
    ]);
    if (placesResult.error || landmarksResult.error) {
      return NextResponse.json({ error: 'Supabase search failed. Check that the SQL schema has been applied.', details: placesResult.error?.message || landmarksResult.error?.message }, { status: 500 });
    }
    const places = (placesResult.data || []) as Place[];
    const landmarks = (landmarksResult.data || []) as Landmark[];
    for (const p of places) {
      let landmarkReference: string | undefined;
      if (p.landmark_id) {
        const { data } = await supabase.from('landmarks').select('name').eq('id', p.landmark_id).maybeSingle();
        if (data?.name) landmarkReference = `${p.landmark_relation || 'near'} ${data.name}`;
      }
      localResults.push({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude, source: 'bolchaal', address: p.description || undefined, landmarkReference });
    }
    for (const l of landmarks) localResults.push({ id: l.id, name: l.name, latitude: l.latitude, longitude: l.longitude, source: 'bolchaal', category: l.category || undefined });
  } else if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json({ error: 'Supabase client could not be initialized. Check environment variables.' }, { status: 500 });
  }

  if (localResults.length) return NextResponse.json({ results: localResults, source: 'bolchaal' });

  // Public Nominatim is a prototype fallback, not a high-volume production geocoder.
  const params = new URLSearchParams({ q: `${query}, ${locality}, India`, format: 'jsonv2', addressdetails: '1', limit: '5', countrycodes: 'in' });
  const osm = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': process.env.NOMINATIM_USER_AGENT || 'BolChaalPrototype/0.1 (replace-contact@example.com)', 'Accept-Language': 'en' },
    cache: 'no-store'
  }).catch(() => null);
  if (!osm?.ok) return NextResponse.json({ error: 'External place search is temporarily unavailable.' }, { status: 502 });
  const rows = await osm.json();
  const results: Destination[] = rows.map((r: any) => ({
    id: `osm-${r.place_id}`, name: r.name || r.display_name?.split(',')[0] || query,
    latitude: Number(r.lat), longitude: Number(r.lon), source: 'openstreetmap',
    category: r.type, address: r.display_name
  }));
  return NextResponse.json({ results, source: 'openstreetmap' });
}
