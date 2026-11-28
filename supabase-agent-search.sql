-- Apply after supabase-robust-search.sql.
ALTER TABLE public.places ADD COLUMN IF NOT EXISTS locality TEXT;
CREATE INDEX IF NOT EXISTS places_reference_area_idx
  ON public.places (latitude, longitude, id)
  WHERE is_active AND landmark_relevance >= 0.65;

CREATE OR REPLACE FUNCTION public.search_agent_places(
  search_text TEXT,
  min_score REAL DEFAULT 0.50,
  search_locality TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  category TEXT,
  description TEXT,
  locality TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  landmark_relevance REAL,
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
      p.id,
      p.name,
      p.category,
      p.description,
      p.locality,
      p.latitude,
      p.longitude,
      p.landmark_relevance,
      p.name AS candidate_text,
      'name'::TEXT AS candidate_source
    FROM public.places AS p
    WHERE p.is_active = TRUE

    UNION ALL

    SELECT
      p.id,
      p.name,
      p.category,
      p.description,
      p.locality,
      p.latitude,
      p.longitude,
      p.landmark_relevance,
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
            WHEN LEAST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) < 3
              THEN 0.0::REAL
            WHEN GREATEST(CHAR_LENGTH(candidate_token.token), CHAR_LENGTH(q.token)) <= 255
              AND levenshtein_less_equal(
                LOWER(candidate_token.token),
                LOWER(q.token),
                2
              ) <= 2
              THEN 1.0::REAL
                - levenshtein_less_equal(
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
        ELSE GREATEST(
          0.65::REAL * tm.token_score
            + 0.25::REAL * GREATEST(
                similarity(c.normalized_text, i.query),
                word_similarity(i.query, c.normalized_text),
                word_similarity(c.normalized_text, i.query)
              )
            + 0.10::REAL * tm.token_coverage,
          0.85::REAL * tm.token_score + 0.15::REAL * tm.token_coverage
        )::REAL
      END AS score
    FROM candidates AS c
    CROSS JOIN input AS i
    JOIN token_metrics AS tm ON tm.candidate_key = c.candidate_key
    WHERE i.query <> ''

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
    r.description,
    r.locality,
    r.latitude,
    r.longitude,
    r.landmark_relevance,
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
    AND (NULLIF(TRIM(search_locality), '') IS NULL OR r.locality IS NULL OR public.normalize_destination_text(r.locality) LIKE '%' || public.normalize_destination_text(split_part(search_locality, ',', 1)) || '%')
    AND r.score >= GREATEST(
      0.0::REAL,
      LEAST(COALESCE(min_score, 0.50::REAL), 1.0::REAL)
    )
  ORDER BY r.score DESC, r.id;
$places$;


GRANT USAGE ON SCHEMA extensions TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_agent_places(TEXT, REAL, TEXT) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
