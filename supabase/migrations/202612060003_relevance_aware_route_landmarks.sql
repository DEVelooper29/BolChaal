-- Reuse existing physical landmark scores and expose them in the route RPC.
-- All existing non-null relevance values and all embeddings are preserved.
BEGIN;

-- Baseline physical navigation prominence (independent of semantic similarity).
-- Baseline maximum is 0.80; the 0.80–1.00 range is reserved for future evidence/manual scoring.
ALTER TABLE public.landmarks
  ADD COLUMN IF NOT EXISTS landmark_relevance real;

CREATE OR REPLACE FUNCTION public.baseline_landmark_relevance(landmark_category text)
RETURNS real
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT (0.80 * CASE
    WHEN lower(trim(landmark_category)) IN (
      'hospital', 'fuel', 'station', 'railway_station', 'bus_station'
    ) THEN 1.00
    WHEN lower(trim(landmark_category)) IN (
      'bus_stop', 'traffic_signals', 'temple', 'mall', 'church', 'mosque'
    ) THEN 0.95
    WHEN lower(trim(landmark_category)) IN (
      'school', 'college', 'university', 'police', 'park',
      'community_centre', 'fire_station'
    ) THEN 0.85
    WHEN lower(trim(landmark_category)) IN (
      'apartments', 'apartment', 'hotel', 'supermarket', 'sports_centre'
    ) THEN 0.75
    WHEN lower(trim(landmark_category)) IN (
      'playground', 'museum', 'marketplace'
    ) THEN 0.70
    WHEN lower(trim(landmark_category)) IN (
      'bank', 'pharmacy', 'chemist', 'clinic', 'post_office',
      'department_store', 'hostel'
    ) THEN 0.65
    WHEN lower(trim(landmark_category)) IN (
      'restaurant', 'fast_food', 'cafe', 'bakery', 'confectionery', 'pastry'
    ) THEN 0.50
    WHEN lower(trim(landmark_category)) IN (
      'car_repair', 'motorcycle_repair', 'repair', 'tyres'
    ) THEN 0.25
    WHEN landmark_category IS NULL OR trim(landmark_category) = ''
      OR lower(trim(landmark_category)) IN ('yes', 'tree', 'kiosk', 'other')
      THEN 0.20
    ELSE 0.35
  END)::real;
$$;

-- Only fill missing scores. Never reset manually assigned or existing baseline values.
UPDATE public.landmarks
SET landmark_relevance = public.baseline_landmark_relevance(category)
WHERE landmark_relevance IS NULL;

-- An omitted value must reach the BEFORE INSERT trigger as NULL.
ALTER TABLE public.landmarks
  ALTER COLUMN landmark_relevance DROP DEFAULT,
  ALTER COLUMN landmark_relevance SET NOT NULL;

ALTER TABLE public.landmarks
  DROP CONSTRAINT IF EXISTS landmark_relevance_range;
ALTER TABLE public.landmarks
  ADD CONSTRAINT landmark_relevance_range
  CHECK (landmark_relevance >= 0 AND landmark_relevance <= 1);

CREATE OR REPLACE FUNCTION public.set_landmark_relevance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.landmark_relevance IS NULL THEN
    NEW.landmark_relevance := public.baseline_landmark_relevance(NEW.category);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_landmark_relevance ON public.landmarks;
CREATE TRIGGER assign_landmark_relevance
BEFORE INSERT ON public.landmarks
FOR EACH ROW EXECUTE FUNCTION public.set_landmark_relevance();


-- PostgreSQL cannot change a RETURNS TABLE signature with CREATE OR REPLACE.
-- Replace in one transaction, restoring the existing restricted grants.
DROP FUNCTION IF EXISTS public.get_route_landmarks(JSONB, DOUBLE PRECISION);
CREATE FUNCTION public.get_route_landmarks(
  route_geojson JSONB,
  corridor_meters DOUBLE PRECISION DEFAULT 100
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
  route_progress DOUBLE PRECISION,
  landmark_relevance DOUBLE PRECISION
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
    ST_LineLocatePoint(route.geom, landmark.location::GEOMETRY) AS route_progress,
    landmark.landmark_relevance::DOUBLE PRECISION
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
