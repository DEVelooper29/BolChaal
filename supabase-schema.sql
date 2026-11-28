-- BolChaal unified place schema.
-- Every searchable destination and every route reference point lives in public.places.
-- Run this file for a NEW Supabase project. Existing two-table projects should run
-- supabase-single-places-migration.sql instead.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.places (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT '{}',
  category TEXT NOT NULL DEFAULT 'other',
  description TEXT,
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  landmark_relevance REAL NOT NULL DEFAULT 0.0
    CHECK (landmark_relevance >= 0.0 AND landmark_relevance <= 1.0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- No public INSERT/UPDATE/DELETE policies are created. Place data and relevance
-- weights are curated through a protected administrative workflow.
