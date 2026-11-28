-- BolChaal: more robust business and landmark search.
-- Run after supabase-schema.sql and supabase-fuzzy-search.sql.
-- Safe to re-run: it adds one optional column and replaces search functions.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch WITH SCHEMA extensions;

-- Businesses need aliases too (common names, local spellings and STT variants).
ALTER TABLE public.places
  ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}';

-- Use the same normalization for the spoken query, database names and aliases.
CREATE OR REPLACE FUNCTION public.normalize_destination_text(input_text TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
PARALLEL SAFE
SET search_path = public, extensions
AS $normalize$
  SELECT TRIM(
    REGEXP_REPLACE(
      REGEXP_REPLACE(
        REGEXP_REPLACE(
          REGEXP_REPLACE(
            LOWER(COALESCE(input_text, '')),
            '[[:punct:]]+',
            ' ',
            'g'
          ),
          '\m(shri|shree)\M',
          'sri',
          'gi'
        ),
        '\mbus[[:space:]]+(stop|stand|station)\M',
        'busstop',
        'gi'
      ),
      '\m(the|a|an)\M',
      ' ',
      'gi'
    )
  );
$normalize$;

-- Fuzzy-match place names AND their aliases.
CREATE OR REPLACE FUNCTION public.search_places(
  search_text TEXT,
  min_score REAL DEFAULT 0.50,
  result_limit INTEGER DEFAULT 8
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
  WITH input AS (
    SELECT public.normalize_destination_text(search_text) AS query
  ),
  query_tokens AS (
    SELECT token, ordinal
    FROM input
    CROSS JOIN LATERAL REGEXP_SPLIT_TO_TABLE(input.query, '[[:space:]]+')
      WITH ORDINALITY AS q(token, ordinal)
    WHERE LENGTH(token) >= 2
  ),
  raw_candidates AS (
    SELECT
      p.id, p.name, p.description, p.latitude, p.longitude,
      p.landmark_id, p.landmark_relation,
      p.name AS candidate_text,
      'name'::TEXT AS candidate_source
    FROM public.places AS p
    WHERE p.is_active = TRUE

    UNION ALL

    SELECT
      p.id, p.name, p.description, p.latitude, p.longitude,
      p.landmark_id, p.landmark_relation,
      a.alias AS candidate_text,
      'alias'::TEXT AS candidate_source
    FROM public.places AS p
    CROSS JOIN LATERAL UNNEST(COALESCE(p.aliases, ARRAY[]::TEXT[])) AS a(alias)
    WHERE p.is_active = TRUE
  ),
  candidates AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY id, candidate_source, candidate_text) AS candidate_key,
      c.*,
      public.normalize_destination_text(c.candidate_text) AS normalized_text
    FROM raw_candidates AS c
    WHERE COALESCE(TRIM(c.candidate_text), '') <> ''
  ),
  token_matches AS (
    SELECT
      c.candidate_key,
      q.ordinal,
      COALESCE(
        MAX(
          CASE
            WHEN LOWER(candidate_token.token) = LOWER(q.token) THEN 1.0::REAL
            WHEN LEAST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) < 3 THEN 0.0::REAL
            WHEN GREATEST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) <= 255
              AND extensions.levenshtein_less_equal(
                LOWER(candidate_token.token),
                LOWER(q.token),
                2
              ) <= 2
              THEN 1.0::REAL
                - extensions.levenshtein_less_equal(
                    LOWER(candidate_token.token),
                    LOWER(q.token),
                    2
                  )::REAL
                  / GREATEST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token))::REAL
            ELSE similarity(LOWER(candidate_token.token), LOWER(q.token))
          END
        ),
        0.0::REAL
      )::REAL AS best_token_score
    FROM candidates AS c
    CROSS JOIN query_tokens AS q
    CROSS JOIN LATERAL REGEXP_SPLIT_TO_TABLE(c.normalized_text, '[[:space:]]+')
      AS candidate_token(token)
    GROUP BY c.candidate_key, q.ordinal
  ),
  token_metrics AS (
    SELECT
      candidate_key,
      AVG(best_token_score)::REAL AS token_score,
      (
        COUNT(*) FILTER (WHERE best_token_score >= 0.38)::REAL
        / NULLIF(COUNT(*)::REAL, 0.0::REAL)
      ) AS token_coverage
    FROM token_matches
    GROUP BY candidate_key
  ),
  scored AS (
    SELECT
      c.*,
      CASE
        WHEN c.normalized_text = i.query THEN 1.0::REAL
        ELSE (
          GREATEST(
            0.65::REAL * tm.token_score
              + 0.25::REAL * GREATEST(
                  similarity(c.normalized_text, i.query),
                  word_similarity(i.query, c.normalized_text),
                  word_similarity(c.normalized_text, i.query)
                )
              + 0.10::REAL * tm.token_coverage,
            0.85::REAL * tm.token_score + 0.15::REAL * tm.token_coverage
          )
        )::REAL
      END AS score
    FROM candidates AS c
    CROSS JOIN input AS i
    JOIN token_metrics AS tm ON tm.candidate_key = c.candidate_key
    WHERE i.query <> ''
      AND tm.token_coverage >= CASE
        WHEN ARRAY_LENGTH(REGEXP_SPLIT_TO_ARRAY(i.query, '[[:space:]]+'), 1) <= 1
          THEN 0.99
        ELSE 0.80
      END
  ),
  ranked AS (
    SELECT
      s.*,
      ROW_NUMBER() OVER (
        PARTITION BY s.id
        ORDER BY s.score DESC,
          CASE WHEN s.candidate_source = 'name' THEN 0 ELSE 1 END
      ) AS entity_rank
    FROM scored AS s
  )
  SELECT
    r.id,
    r.name,
    r.description,
    r.latitude,
    r.longitude,
    r.landmark_id,
    r.landmark_relation,
    r.score AS match_score,
    CASE
      WHEN r.normalized_text = public.normalize_destination_text(search_text)
        AND r.candidate_source = 'name' THEN 'exact_name'
      WHEN r.normalized_text = public.normalize_destination_text(search_text)
        AND r.candidate_source = 'alias' THEN 'exact_alias'
      WHEN r.candidate_source = 'alias' THEN 'fuzzy_alias'
      ELSE 'fuzzy_name'
    END AS match_type
  FROM ranked AS r
  WHERE r.entity_rank = 1
    AND r.score >= GREATEST(0.0::REAL, LEAST(COALESCE(min_score, 0.50::REAL), 1.0::REAL))
  ORDER BY r.score DESC
  LIMIT GREATEST(1, LEAST(COALESCE(result_limit, 8), 20));
$places$;

GRANT EXECUTE ON FUNCTION public.normalize_destination_text(TEXT)
TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.search_places(TEXT, REAL, INTEGER)
TO anon, authenticated;

-- Fuzzy-match landmark names AND aliases.
CREATE OR REPLACE FUNCTION public.search_landmarks(
  search_text TEXT,
  min_score REAL DEFAULT 0.50,
  result_limit INTEGER DEFAULT 8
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
AS $landmarks$
  WITH input AS (
    SELECT public.normalize_destination_text(search_text) AS query
  ),
  query_tokens AS (
    SELECT token, ordinal
    FROM input
    CROSS JOIN LATERAL REGEXP_SPLIT_TO_TABLE(input.query, '[[:space:]]+')
      WITH ORDINALITY AS q(token, ordinal)
    WHERE LENGTH(token) >= 2
  ),
  raw_candidates AS (
    SELECT
      l.id, l.name, l.category, l.latitude, l.longitude,
      l.name AS candidate_text,
      'name'::TEXT AS candidate_source
    FROM public.landmarks AS l
    WHERE l.is_active = TRUE

    UNION ALL

    SELECT
      l.id, l.name, l.category, l.latitude, l.longitude,
      a.alias AS candidate_text,
      'alias'::TEXT AS candidate_source
    FROM public.landmarks AS l
    CROSS JOIN LATERAL UNNEST(COALESCE(l.aliases, ARRAY[]::TEXT[])) AS a(alias)
    WHERE l.is_active = TRUE
  ),
  candidates AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY id, candidate_source, candidate_text) AS candidate_key,
      c.*,
      public.normalize_destination_text(c.candidate_text) AS normalized_text
    FROM raw_candidates AS c
    WHERE COALESCE(TRIM(c.candidate_text), '') <> ''
  ),
  token_matches AS (
    SELECT
      c.candidate_key,
      q.ordinal,
      COALESCE(
        MAX(
          CASE
            WHEN LOWER(candidate_token.token) = LOWER(q.token) THEN 1.0::REAL
            WHEN LEAST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) < 3 THEN 0.0::REAL
            WHEN GREATEST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) <= 255
              AND extensions.levenshtein_less_equal(
                LOWER(candidate_token.token),
                LOWER(q.token),
                2
              ) <= 2
              THEN 1.0::REAL
                - extensions.levenshtein_less_equal(
                    LOWER(candidate_token.token),
                    LOWER(q.token),
                    2
                  )::REAL
                  / GREATEST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token))::REAL
            ELSE similarity(LOWER(candidate_token.token), LOWER(q.token))
          END
        ),
        0.0::REAL
      )::REAL AS best_token_score
    FROM candidates AS c
    CROSS JOIN query_tokens AS q
    CROSS JOIN LATERAL REGEXP_SPLIT_TO_TABLE(c.normalized_text, '[[:space:]]+')
      AS candidate_token(token)
    GROUP BY c.candidate_key, q.ordinal
  ),
  token_metrics AS (
    SELECT
      candidate_key,
      AVG(best_token_score)::REAL AS token_score,
      (
        COUNT(*) FILTER (WHERE best_token_score >= 0.38)::REAL
        / NULLIF(COUNT(*)::REAL, 0.0::REAL)
      ) AS token_coverage
    FROM token_matches
    GROUP BY candidate_key
  ),
  scored AS (
    SELECT
      c.*,
      CASE
        WHEN c.normalized_text = i.query THEN 1.0::REAL
        ELSE (
          GREATEST(
            0.65::REAL * tm.token_score
              + 0.25::REAL * GREATEST(
                  similarity(c.normalized_text, i.query),
                  word_similarity(i.query, c.normalized_text),
                  word_similarity(c.normalized_text, i.query)
                )
              + 0.10::REAL * tm.token_coverage,
            0.85::REAL * tm.token_score + 0.15::REAL * tm.token_coverage
          )
        )::REAL
      END AS score
    FROM candidates AS c
    CROSS JOIN input AS i
    JOIN token_metrics AS tm ON tm.candidate_key = c.candidate_key
    WHERE i.query <> ''
      AND tm.token_coverage >= CASE
        WHEN ARRAY_LENGTH(REGEXP_SPLIT_TO_ARRAY(i.query, '[[:space:]]+'), 1) <= 1
          THEN 0.99
        ELSE 0.80
      END
  ),
  ranked AS (
    SELECT
      s.*,
      ROW_NUMBER() OVER (
        PARTITION BY s.id
        ORDER BY s.score DESC,
          CASE WHEN s.candidate_source = 'name' THEN 0 ELSE 1 END
      ) AS entity_rank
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
      WHEN r.normalized_text = public.normalize_destination_text(search_text)
        AND r.candidate_source = 'name' THEN 'exact_name'
      WHEN r.normalized_text = public.normalize_destination_text(search_text)
        AND r.candidate_source = 'alias' THEN 'exact_alias'
      WHEN r.candidate_source = 'alias' THEN 'fuzzy_alias'
      ELSE 'fuzzy_name'
    END AS match_type
  FROM ranked AS r
  WHERE r.entity_rank = 1
    AND r.score >= GREATEST(0.0::REAL, LEAST(COALESCE(min_score, 0.50::REAL), 1.0::REAL))
  ORDER BY r.score DESC
  LIMIT GREATEST(1, LEAST(COALESCE(result_limit, 8), 20));
$landmarks$;

GRANT EXECUTE ON FUNCTION public.search_landmarks(TEXT, REAL, INTEGER)
TO anon, authenticated;

-- The migration is rerunnable. Refresh PostgREST so the API sees the updated RPCs.
NOTIFY pgrst, 'reload schema';
