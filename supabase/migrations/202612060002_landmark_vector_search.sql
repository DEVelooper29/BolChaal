-- Apply after the one-time landmark embedding backfill schema.
-- Exact cosine search is sufficient for the current ~4,266 rows.
BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

-- Safe for an existing backfilled database; also allows fresh installations.
ALTER TABLE public.landmarks
  ADD COLUMN IF NOT EXISTS embedding vector(1024),
  ADD COLUMN IF NOT EXISTS embedding_text text,
  ADD COLUMN IF NOT EXISTS embedding_model text,
  ADD COLUMN IF NOT EXISTS embedding_model_digest text,
  ADD COLUMN IF NOT EXISTS embedding_hash text,
  ADD COLUMN IF NOT EXISTS embedded_at timestamptz;

CREATE OR REPLACE FUNCTION public.search_landmark_embeddings(
  query_embedding text,
  query_model text,
  query_model_digest text,
  result_limit integer DEFAULT 50,
  excluded_ids text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (
  osm_id bigint,
  osm_type text,
  name text,
  aliases text[],
  category text,
  latitude double precision,
  longitude double precision,
  source text,
  osm_tags jsonb,
  semantic_similarity double precision
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, extensions
AS $$
  SELECT l.osm_id, l.osm_type, l.name, l.aliases, l.category,
         l.latitude, l.longitude, l.source, l.osm_tags,
         1 - (l.embedding <=> query_embedding::vector(1024))
  FROM public.landmarks AS l
  WHERE l.embedding IS NOT NULL
    AND l.embedding_model = query_model
    AND l.embedding_model_digest = query_model_digest
    AND NULLIF(query_model_digest, '') IS NOT NULL
    AND NOT (l.osm_type || ':' || l.osm_id::text = ANY(COALESCE(excluded_ids, ARRAY[]::text[])))
  ORDER BY l.embedding <=> query_embedding::vector(1024), l.osm_type, l.osm_id
  LIMIT GREATEST(1, LEAST(COALESCE(result_limit, 50), 100));
$$;
REVOKE ALL ON FUNCTION public.search_landmark_embeddings(text, text, text, integer, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_landmark_embeddings(text, text, text, integer, text[])
  TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
