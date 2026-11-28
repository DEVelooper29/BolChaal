-- Navigation landmarks and deterministic PostGIS route-corridor RPC.
-- Non-destructive and safe to re-run against a compatible schema.

BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS public.landmarks (
  osm_id BIGINT NOT NULL,
  osm_type TEXT NOT NULL CHECK (osm_type IN ('node', 'way', 'relation')),
  name TEXT NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  category TEXT,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  location GEOGRAPHY(Point, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::GEOGRAPHY
  ) STORED,
  source TEXT NOT NULL DEFAULT 'openstreetmap',
  osm_tags JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (osm_type, osm_id)
);

DO $compatibility$
DECLARE
  missing_columns TEXT[];
BEGIN
  SELECT ARRAY_AGG(required.name ORDER BY required.name)
  INTO missing_columns
  FROM (VALUES
    ('osm_id'), ('osm_type'), ('name'), ('aliases'), ('category'),
    ('latitude'), ('longitude'), ('location'), ('source'), ('osm_tags'),
    ('created_at'), ('updated_at')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns AS existing
    WHERE existing.table_schema = 'public'
      AND existing.table_name = 'landmarks'
      AND existing.column_name = required.name
  );

  IF missing_columns IS NOT NULL THEN
    RAISE EXCEPTION 'Incompatible public.landmarks schema; missing columns: %', missing_columns;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.landmarks'::regclass
      AND contype = 'p'
      AND pg_get_constraintdef(oid) LIKE 'PRIMARY KEY (osm_type, osm_id)%'
  ) THEN
    RAISE EXCEPTION 'Incompatible public.landmarks schema; expected primary key (osm_type, osm_id)';
  END IF;
END;
$compatibility$;

CREATE INDEX IF NOT EXISTS landmarks_location_gist_idx
  ON public.landmarks USING GIST (location);

ALTER TABLE public.landmarks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.landmarks FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_route_landmarks(
  route_geojson JSONB,
  corridor_meters DOUBLE PRECISION DEFAULT 50
)
RETURNS TABLE (
  osm_id BIGINT,
  osm_type TEXT,
  name TEXT,
  category TEXT,
  aliases TEXT[],
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  distance_from_route DOUBLE PRECISION,
  route_progress DOUBLE PRECISION
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $route_landmarks$
  WITH route AS (
    SELECT ST_SetSRID(ST_GeomFromGeoJSON(route_geojson), 4326) AS geom
  )
  SELECT
    landmark.osm_id,
    landmark.osm_type,
    landmark.name,
    landmark.category,
    landmark.aliases,
    landmark.latitude,
    landmark.longitude,
    ST_Distance(landmark.location, route.geom::GEOGRAPHY) AS distance_from_route,
    ST_LineLocatePoint(route.geom, landmark.location::GEOMETRY) AS route_progress
  FROM public.landmarks AS landmark
  CROSS JOIN route
  WHERE corridor_meters > 0
    AND ST_DWithin(
      landmark.location,
      route.geom::GEOGRAPHY,
      corridor_meters
    )
  ORDER BY
    route_progress ASC,
    distance_from_route ASC,
    landmark.osm_type ASC,
    landmark.osm_id ASC;
$route_landmarks$;

REVOKE ALL ON FUNCTION public.get_route_landmarks(JSONB, DOUBLE PRECISION)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_route_landmarks(JSONB, DOUBLE PRECISION)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
