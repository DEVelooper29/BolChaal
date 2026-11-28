import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { apiError, apiLog } from '@/lib/server-log';
import type { Destination } from '@/types';

export const runtime = 'nodejs';

// Keep the matching input focused on the destination, not the spoken command.
function normalizeDestinationQuery(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[.,!?;:()[\]{}"'’]/g, ' ')
    .replace(/\b(?:please|take me to|take us to|navigate me to|navigate to|directions to|route to|how do i get to|find|search for|go to|i want to go to)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type FuzzyPlaceMatch = {
  id: string;
  name: string;
  description: string | null;
  latitude: number;
  longitude: number;
  landmark_id: string | null;
  landmark_relation: string | null;
  match_score: number;
  match_type: string;
};

type FuzzyMatch = {
  id: string;
  name: string;
  category: string | null;
  latitude: number;
  longitude: number;
  match_score: number;
  match_type: string;
};

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const rawQuery = request.nextUrl.searchParams.get('q')?.trim();
  const locality = request.nextUrl.searchParams.get('locality')?.trim() || 'Siddapura, Bengaluru';

  if (!rawQuery) {
    apiError('destination', 'query_missing', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Destination query is required.' }, { status: 400 });
  }

  const query = normalizeDestinationQuery(rawQuery);
  if (!query) {
    return NextResponse.json({ error: 'Please say the destination name.' }, { status: 400 });
  }

  const relationMatch = query.match(/\b(?:opposite\s+to|opposite|beside|next\s+to|near|behind|in\s+front\s+of|adjacent\s+to)\b/i);
  const hasRelationship = Boolean(relationMatch);
  const relationIndex = relationMatch?.index ?? -1;
  const placeQuery = hasRelationship ? query.slice(0, relationIndex).trim() : query;
  const landmarkQuery = hasRelationship
    ? query.slice(relationIndex + (relationMatch?.[0].length || 0)).trim()
    : query;

  apiLog('destination', 'request_started', {
    queryCharacters: query.length,
    localityCharacters: locality.length,
    supabaseConfigured: Boolean(supabase)
  });

  const localResults: Destination[] = [];
  let fuzzyPlaceCount = 0;
  let fuzzyLandmarkCount = 0;

  if (supabase) {
    // Search businesses and landmarks independently. Prefer a matching business
    // because landmark names may also appear as context in a spoken request.
    const [placesResult, landmarksResult] = await Promise.all([
      supabase.rpc('search_places', {
        search_text: placeQuery || query,
        min_score: 0.55,
        result_limit: 8
      }),
      supabase.rpc('search_landmarks', {
        search_text: landmarkQuery || query,
        min_score: 0.55,
        result_limit: 8
      })
    ]);

    if (placesResult.error || landmarksResult.error) {
      const details = placesResult.error?.message || landmarksResult.error?.message;
      apiError('destination', 'supabase_search_failed', {
        durationMs: Date.now() - startedAt,
        placesError: Boolean(placesResult.error),
        landmarksError: Boolean(landmarksResult.error)
      });
      return NextResponse.json({
        error: 'Supabase search failed. Check that the schema and fuzzy search SQL functions have been applied.',
        details
      }, { status: 500 });
    }

    const places = (placesResult.data || []) as FuzzyPlaceMatch[];
    const landmarks = (landmarksResult.data || []) as FuzzyMatch[];
    const requestedLandmarkIds = new Set(landmarks.map((landmark) => landmark.id));
    const matchedPlaces = hasRelationship && landmarks.length > 0
      ? places.filter((place) => !place.landmark_id || requestedLandmarkIds.has(place.landmark_id))
      : places;
    fuzzyPlaceCount = matchedPlaces.length;
    fuzzyLandmarkCount = landmarks.length;

    for (const p of matchedPlaces) {
      let landmarkReference: string | undefined;
      if (p.landmark_id) {
        const { data, error } = await supabase
          .from('landmarks')
          .select('name')
          .eq('id', p.landmark_id)
          .maybeSingle();
        if (error) {
          apiError('destination', 'landmark_reference_lookup_failed', {
            durationMs: Date.now() - startedAt
          });
        }
        if (data?.name) landmarkReference = `${p.landmark_relation || 'near'} ${data.name}`;
      }

      localResults.push({
        id: p.id,
        name: p.name,
        latitude: p.latitude,
        longitude: p.longitude,
        source: 'bolchaal',
        address: p.description || undefined,
        landmarkReference
      });
    }

    // A registered business is the intended destination when one matches;
    // use landmark candidates only when no business matched.
    if (matchedPlaces.length === 0 && !hasRelationship) {
      for (const landmark of landmarks) {
        localResults.push({
          id: landmark.id,
          name: landmark.name,
          latitude: landmark.latitude,
          longitude: landmark.longitude,
          source: 'bolchaal',
          category: landmark.category || undefined
        });
      }
    }
  } else if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    apiError('destination', 'supabase_client_unavailable', {
      durationMs: Date.now() - startedAt
    });
    return NextResponse.json({
      error: 'Supabase client could not be initialized. Check environment variables.'
    }, { status: 500 });
  }

  if (localResults.length) {
    apiLog('destination', 'completed', {
      source: 'bolchaal',
      resultCount: localResults.length,
      fuzzyPlaceCount,
      fuzzyLandmarkCount: fuzzyPlaceCount > 0 ? 0 : fuzzyLandmarkCount,
      durationMs: Date.now() - startedAt
    });
    return NextResponse.json({ results: localResults, source: 'bolchaal' });
  }

  // Public Nominatim is a prototype fallback, not a high-volume production geocoder.
  const params = new URLSearchParams({
    q: `${placeQuery || query}, ${locality}, India`,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
    countrycodes: 'in'
  });

  apiLog('destination', 'nominatim_fallback_started', {
    durationMs: Date.now() - startedAt
  });

  const osm = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: {
      'User-Agent': process.env.NOMINATIM_USER_AGENT || 'BolChaalPrototype/0.1 (replace-contact@example.com)',
      'Accept-Language': 'en'
    },
    cache: 'no-store'
  }).catch(() => null);

  if (!osm?.ok) {
    apiError('destination', 'nominatim_failed', {
      status: osm?.status,
      durationMs: Date.now() - startedAt
    });
    return NextResponse.json({
      error: 'External place search is temporarily unavailable.'
    }, { status: 502 });
  }

  const rows = await osm.json().catch(() => null);
  if (!Array.isArray(rows)) {
    apiError('destination', 'nominatim_invalid_response', {
      status: osm.status,
      durationMs: Date.now() - startedAt
    });
    return NextResponse.json({
      error: 'External place search returned an invalid response.'
    }, { status: 502 });
  }

  const results: Destination[] = rows.map((r: any) => ({
    id: `osm-${r.place_id}`,
    name: r.name || r.display_name?.split(',')[0] || query,
    latitude: Number(r.lat),
    longitude: Number(r.lon),
    source: 'openstreetmap',
    category: r.type,
    address: r.display_name
  }));

  apiLog('destination', 'completed', {
    source: 'openstreetmap',
    resultCount: results.length,
    durationMs: Date.now() - startedAt
  });

  return NextResponse.json({ results, source: 'openstreetmap' });
}
