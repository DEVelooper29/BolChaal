-- DEPRECATED AND INCOMPATIBLE WITH THE POSTGIS LANDMARK SCHEMA.
-- DO NOT RUN: public.landmarks is the authoritative navigation landmark table.
-- Use supabase/migrations/202611280001_navigation_landmarks.sql instead.
DO $deprecated$
BEGIN
  RAISE EXCEPTION 'Deprecated migration blocked: it would destroy public.landmarks. Apply the versioned navigation-landmarks migration instead.';
END;
$deprecated$;

-- Historical migration retained for audit context only. Execution stops above.
-- Consolidate the legacy landmarks and places tables into public.places.
-- Run ONCE on an existing BolChaal database that still has both tables.
-- Back up the Supabase database before applying this destructive schema migration.

BEGIN;

-- Old RPC signatures reference the legacy split-table columns. Drop them before
-- altering the return shape or removing those columns.
DROP FUNCTION IF EXISTS public.search_landmarks(TEXT, REAL, INTEGER);
DROP FUNCTION IF EXISTS public.search_places(TEXT, REAL, INTEGER);

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch WITH SCHEMA extensions;

ALTER TABLE public.places
  ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS landmark_relevance REAL NOT NULL DEFAULT 0.10;

-- Existing business rows are destinations, but are not automatically considered
-- prominent reference points.
UPDATE public.places
SET
  aliases = COALESCE(aliases, ARRAY[]::TEXT[]),
  category = COALESCE(NULLIF(category, ''), 'business'),
  landmark_relevance = COALESCE(landmark_relevance, 0.10);

ALTER TABLE public.places
  ALTER COLUMN aliases SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN aliases SET NOT NULL,
  ALTER COLUMN category SET DEFAULT 'other',
  ALTER COLUMN category SET NOT NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.places'::regclass
      AND conname = 'places_landmark_relevance_range'
  ) THEN
    ALTER TABLE public.places
      ADD CONSTRAINT places_landmark_relevance_range
      CHECK (landmark_relevance >= 0.0 AND landmark_relevance <= 1.0);
  END IF;
END;
$constraint$;

-- Copy old landmark records into places, retaining their aliases and UUIDs.
DO $copy_landmarks$
BEGIN
  IF to_regclass('public.landmarks') IS NOT NULL THEN
    INSERT INTO public.places (
      id, name, aliases, category, description, latitude, longitude,
      landmark_relevance, is_active, created_at
    )
    SELECT
      l.id,
      l.name,
      COALESCE(l.aliases, ARRAY[]::TEXT[]),
      COALESCE(NULLIF(l.category, ''), 'landmark'),
      NULL,
      l.latitude,
      l.longitude,
      CASE
        WHEN LOWER(COALESCE(l.category, '')) ~ '(bus|metro|station|rail|hospital)'
          THEN 1.00::REAL
        WHEN LOWER(COALESCE(l.category, '')) ~ '(school|college|park|market|junction)'
          THEN 0.90::REAL
        ELSE 0.80::REAL
      END,
      l.is_active,
      l.created_at
    FROM public.landmarks AS l
    ON CONFLICT (id) DO NOTHING;
  END IF;
END;
$copy_landmarks$;

-- Remove FK constraints to landmarks, then remove the owner-entered association
-- fields. The system will use relevance-weighted geographic proximity instead.
DO $drop_landmark_fks$
DECLARE
  fk_name TEXT;
BEGIN
  IF to_regclass('public.landmarks') IS NOT NULL THEN
    FOR fk_name IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.places'::regclass
        AND confrelid = 'public.landmarks'::regclass
    LOOP
      EXECUTE FORMAT('ALTER TABLE public.places DROP CONSTRAINT %I', fk_name);
    END LOOP;
  END IF;
END;
$drop_landmark_fks$;

ALTER TABLE public.places
  DROP COLUMN IF EXISTS landmark_id,
  DROP COLUMN IF EXISTS landmark_relation;

DROP TABLE IF EXISTS public.landmarks;

CREATE INDEX IF NOT EXISTS places_active_name_idx
  ON public.places (is_active, name);
CREATE INDEX IF NOT EXISTS places_landmark_relevance_idx
  ON public.places (is_active, landmark_relevance DESC);

ALTER TABLE public.places ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active places" ON public.places;
CREATE POLICY "Public can read active places" ON public.places
  FOR SELECT TO anon, authenticated
  USING (is_active = TRUE);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON TABLE public.places TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
