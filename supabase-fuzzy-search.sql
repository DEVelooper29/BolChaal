-- BolChaal: typo-tolerant business and landmark search.
-- Run this once in the Supabase SQL Editor after applying supabase-schema.sql.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;


-- Search registered businesses as well as landmarks. word_similarity(candidate, query)
-- lets a business name match even when the spoken query includes landmark context.
CREATE OR REPLACE FUNCTION public.search_places(
  search_text TEXT,
  min_score REAL DEFAULT 0.55,
  result_limit INTEGER DEFAULT 5
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  landmark_id UUID,
  landmark_relation TEXT,
  match_score REAL,
  match_type TEXT
)
LANGUAGE SQL
STABLE
SET search_path = public, extensions
AS $places$
  WITH normalized_input AS (
    SELECT REGEXP_REPLACE(
      LOWER(TRIM(COALESCE(search_text, ''))),
      '[[:punct:]]+',
      ' ',
      'g'
    ) AS raw_text
  ),
  cleaned_input AS (
    SELECT REGEXP_REPLACE(raw_text, '[[:space:]]+', ' ', 'g') AS query
    FROM normalized_input
  ),
  scored AS (
    SELECT
      p.*,
      CASE
        WHEN LOWER(TRIM(p.name)) = q.query THEN 1.0::REAL
        ELSE GREATEST(
          similarity(LOWER(p.name), q.query),
          GREATEST(
            word_similarity(LOWER(p.name), q.query),
            word_similarity(q.query, LOWER(p.name))
          )
        )
      END AS score
    FROM public.places AS p
    CROSS JOIN cleaned_input AS q
    WHERE p.is_active = TRUE
      AND q.query <> ''
  )
  SELECT
    s.id,
    s.name,
    s.description,
    s.latitude,
    s.longitude,
    s.landmark_id,
    s.landmark_relation,
    s.score AS match_score,
    CASE
      WHEN s.score = 1.0 THEN 'exact_name'
      ELSE 'fuzzy_name'
    END AS match_type
  FROM scored AS s
  WHERE s.score >= GREATEST(0, LEAST(min_score, 1))
  ORDER BY s.score DESC
  LIMIT GREATEST(1, LEAST(result_limit, 20));
$places$;

GRANT EXECUTE ON FUNCTION public.search_places(TEXT, REAL, INTEGER)
TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.search_landmarks(
  search_text TEXT,
  min_score REAL DEFAULT 0.55,
  result_limit INTEGER DEFAULT 5
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  category TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  match_score REAL,
  match_type TEXT
)
LANGUAGE SQL
STABLE
SET search_path = public, extensions
AS $$
  WITH normalized_input AS (
    SELECT REGEXP_REPLACE(
      LOWER(TRIM(COALESCE(search_text, ''))),
      '[[:punct:]]+',
      ' ',
      'g'
    ) AS raw_text
  ),
  cleaned_input AS (
    SELECT REGEXP_REPLACE(raw_text, '[[:space:]]+', ' ', 'g') AS query
    FROM normalized_input
  ),
  candidates AS (
    SELECT
      l.id, l.name, l.category, l.latitude, l.longitude,
      l.name AS candidate_text, 'name'::TEXT AS source
    FROM public.landmarks AS l
    WHERE l.is_active = TRUE

    UNION ALL

    SELECT
      l.id, l.name, l.category, l.latitude, l.longitude,
      a.alias AS candidate_text, 'alias'::TEXT AS source
    FROM public.landmarks AS l
    CROSS JOIN LATERAL UNNEST(COALESCE(l.aliases, ARRAY[]::TEXT[])) AS a(alias)
    WHERE l.is_active = TRUE
  ),
  scored AS (
    SELECT
      c.*,
      CASE
        WHEN LOWER(TRIM(c.candidate_text)) = q.query THEN 1.0::REAL
        ELSE GREATEST(
          similarity(LOWER(c.candidate_text), q.query),
          GREATEST(
            word_similarity(LOWER(c.candidate_text), q.query),
            word_similarity(q.query, LOWER(c.candidate_text))
          )
        )
      END AS score
    FROM candidates AS c
    CROSS JOIN cleaned_input AS q
    WHERE q.query <> ''
  ),
  ranked AS (
    SELECT
      s.*,
      ROW_NUMBER() OVER (
        PARTITION BY s.id
        ORDER BY s.score DESC,
          CASE WHEN s.source = 'name' THEN 0 ELSE 1 END
      ) AS row_num
    FROM scored AS s
  )
  SELECT
    r.id,
    r.name,
    r.category,
    r.latitude,
    r.longitude,
    r.score AS match_score,
    CASE
      WHEN r.score = 1.0 AND r.source = 'name' THEN 'exact_name'
      WHEN r.score = 1.0 AND r.source = 'alias' THEN 'exact_alias'
      WHEN r.source = 'name' THEN 'fuzzy_name'
      ELSE 'fuzzy_alias'
    END AS match_type
  FROM ranked AS r
  WHERE r.row_num = 1
    AND r.score >= GREATEST(0, LEAST(min_score, 1))
  ORDER BY r.score DESC
  LIMIT GREATEST(1, LEAST(result_limit, 20));
$$;

GRANT EXECUTE ON FUNCTION public.search_landmarks(TEXT, REAL, INTEGER)
TO anon, authenticated;
