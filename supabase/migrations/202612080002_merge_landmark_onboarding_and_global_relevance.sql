-- Consolidate onboarding completion into user_landmark_preferences.
-- Familiarity is a deliberately weak global relevance signal (0.1 evidence weight),
-- while explicit post-navigation feedback remains full-weight evidence.

BEGIN;

ALTER TABLE public.landmarks
  ADD COLUMN IF NOT EXISTS relevance_familiar_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.landmarks
  DROP CONSTRAINT IF EXISTS landmarks_relevance_familiar_count_nonnegative;
ALTER TABLE public.landmarks
  ADD CONSTRAINT landmarks_relevance_familiar_count_nonnegative
  CHECK (relevance_familiar_count >= 0);

-- Backfill the live number of users who currently mark each landmark familiar.
UPDATE public.landmarks AS landmark
SET relevance_familiar_count = preferences.familiar_count
FROM (
  SELECT osm_type, osm_id, COUNT(*)::INTEGER AS familiar_count
  FROM public.user_landmark_preferences
  WHERE onboarding_familiar = TRUE
  GROUP BY osm_type, osm_id
) AS preferences
WHERE landmark.osm_type = preferences.osm_type
  AND landmark.osm_id = preferences.osm_id;

CREATE OR REPLACE FUNCTION public.refresh_landmark_global_relevance(
  p_osm_type TEXT,
  p_osm_id BIGINT
)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.landmarks
  SET landmark_relevance = LEAST(1.0, GREATEST(0.0,
    (
      20.0 * landmark_relevance_baseline
      + relevance_positive_count
      + (0.10 * relevance_familiar_count)
    ) / (
      20.0
      + relevance_positive_count
      + relevance_negative_count
      + (0.10 * relevance_familiar_count)
    )
  )),
  updated_at = NOW()
  WHERE osm_type = p_osm_type AND osm_id = p_osm_id;
$$;

-- Recalculate existing rows once so any onboarding choices already saved
-- before this migration begin contributing at the intentionally small weight.
UPDATE public.landmarks AS landmark
SET landmark_relevance = LEAST(1.0, GREATEST(0.0,
  (
    20.0 * landmark.landmark_relevance_baseline
    + landmark.relevance_positive_count
    + (0.10 * landmark.relevance_familiar_count)
  ) / (
    20.0
    + landmark.relevance_positive_count
    + landmark.relevance_negative_count
    + (0.10 * landmark.relevance_familiar_count)
  )
));

CREATE OR REPLACE FUNCTION public.complete_landmark_onboarding(
  p_user_id UUID,
  p_landmark_ids JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  item JSONB;
  old_preference RECORD;
  selected_type TEXT;
  selected_id BIGINT;
  was_familiar BOOLEAN;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::TEXT, 0));

  IF jsonb_typeof(p_landmark_ids) <> 'array'
     OR jsonb_array_length(p_landmark_ids) <> 3 THEN
    RAISE EXCEPTION 'Exactly three landmarks must be selected';
  END IF;

  IF (
    SELECT COUNT(DISTINCT (value->>'osmType') || ':' || (value->>'osmId'))
    FROM jsonb_array_elements(p_landmark_ids)
  ) <> 3 THEN
    RAISE EXCEPTION 'Choose three distinct landmarks';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_landmark_ids) AS selected(value)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.landmarks AS landmark
      WHERE landmark.osm_type = selected.value->>'osmType'
        AND landmark.osm_id = (selected.value->>'osmId')::BIGINT
    )
  ) THEN
    RAISE EXCEPTION 'Selected landmark does not exist';
  END IF;

  -- Remove familiarity from landmarks no longer in the user's selected set.
  -- Decrement the global count exactly once for each actual state transition.
  FOR old_preference IN
    SELECT osm_type, osm_id
    FROM public.user_landmark_preferences
    WHERE user_id = p_user_id AND onboarding_familiar = TRUE
    FOR UPDATE
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_landmark_ids) AS selected(value)
      WHERE selected.value->>'osmType' = old_preference.osm_type
        AND (selected.value->>'osmId')::BIGINT = old_preference.osm_id
    ) THEN
      UPDATE public.user_landmark_preferences
      SET onboarding_familiar = FALSE, updated_at = NOW()
      WHERE user_id = p_user_id
        AND osm_type = old_preference.osm_type
        AND osm_id = old_preference.osm_id;

      UPDATE public.landmarks
      SET relevance_familiar_count = GREATEST(0, relevance_familiar_count - 1)
      WHERE osm_type = old_preference.osm_type
        AND osm_id = old_preference.osm_id;

      PERFORM public.refresh_landmark_global_relevance(
        old_preference.osm_type, old_preference.osm_id
      );
    END IF;
  END LOOP;

  -- Add familiarity only when the user/landmark pair was not already active.
  -- Re-submitting the same three choices therefore cannot inflate global scores.
  FOR item IN SELECT value FROM jsonb_array_elements(p_landmark_ids)
  LOOP
    selected_type := item->>'osmType';
    selected_id := (item->>'osmId')::BIGINT;

    SELECT onboarding_familiar
    INTO was_familiar
    FROM public.user_landmark_preferences
    WHERE user_id = p_user_id
      AND osm_type = selected_type
      AND osm_id = selected_id
    FOR UPDATE;

    IF NOT COALESCE(was_familiar, FALSE) THEN
      INSERT INTO public.user_landmark_preferences
        (user_id, osm_type, osm_id, onboarding_familiar, updated_at)
      VALUES (p_user_id, selected_type, selected_id, TRUE, NOW())
      ON CONFLICT (user_id, osm_type, osm_id)
      DO UPDATE SET onboarding_familiar = TRUE, updated_at = NOW();

      UPDATE public.landmarks
      SET relevance_familiar_count = relevance_familiar_count + 1
      WHERE osm_type = selected_type AND osm_id = selected_id;

      PERFORM public.refresh_landmark_global_relevance(selected_type, selected_id);
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_landmark_feedback(
  p_user_id UUID,
  p_feedback_id UUID,
  p_landmark_ids JSONB,
  p_helpful BOOLEAN
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  item JSONB;
  selected_type TEXT;
  selected_id BIGINT;
  applied_count INTEGER := 0;
  inserted_count INTEGER;
BEGIN
  IF jsonb_typeof(p_landmark_ids) <> 'array'
     OR jsonb_array_length(p_landmark_ids) < 1
     OR jsonb_array_length(p_landmark_ids) > 30 THEN
    RAISE EXCEPTION 'Feedback must include between 1 and 30 announced landmarks';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_landmark_ids)
  LOOP
    selected_type := item->>'osmType';
    selected_id := (item->>'osmId')::BIGINT;
    IF selected_type NOT IN ('node', 'way', 'relation') THEN
      RAISE EXCEPTION 'Invalid landmark type';
    END IF;

    INSERT INTO public.landmark_feedback_events
      (user_id, feedback_id, osm_type, osm_id, helpful)
    VALUES (p_user_id, p_feedback_id, selected_type, selected_id, p_helpful)
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    IF inserted_count = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.user_landmark_preferences
      (user_id, osm_type, osm_id, helpful_count, unhelpful_count, updated_at)
    VALUES (
      p_user_id, selected_type, selected_id,
      CASE WHEN p_helpful THEN 1 ELSE 0 END,
      CASE WHEN p_helpful THEN 0 ELSE 1 END,
      NOW()
    )
    ON CONFLICT (user_id, osm_type, osm_id)
    DO UPDATE SET
      helpful_count = public.user_landmark_preferences.helpful_count + CASE WHEN p_helpful THEN 1 ELSE 0 END,
      unhelpful_count = public.user_landmark_preferences.unhelpful_count + CASE WHEN p_helpful THEN 0 ELSE 1 END,
      updated_at = NOW();

    UPDATE public.landmarks
    SET relevance_positive_count = relevance_positive_count + CASE WHEN p_helpful THEN 1 ELSE 0 END,
        relevance_negative_count = relevance_negative_count + CASE WHEN p_helpful THEN 0 ELSE 1 END
    WHERE osm_type = selected_type AND osm_id = selected_id;

    PERFORM public.refresh_landmark_global_relevance(selected_type, selected_id);
    applied_count := applied_count + 1;
  END LOOP;

  RETURN applied_count;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_landmark_global_relevance(TEXT, BIGINT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_landmark_onboarding(UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_landmark_feedback(UUID, UUID, JSONB, BOOLEAN)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.complete_landmark_onboarding(UUID, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.record_landmark_feedback(UUID, UUID, JSONB, BOOLEAN)
  TO service_role;

-- Completion is now inferred from three active familiarity rows.
DROP TABLE IF EXISTS public.user_landmark_onboarding;

NOTIFY pgrst, 'reload schema';
COMMIT;
