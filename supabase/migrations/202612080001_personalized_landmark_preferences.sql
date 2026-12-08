-- Per-user landmark familiarity/usefulness and global post-navigation evidence.
-- Existing landmark relevance values are preserved as category/manual priors.

BEGIN;

ALTER TABLE public.landmarks
  ADD COLUMN IF NOT EXISTS landmark_relevance_baseline REAL,
  ADD COLUMN IF NOT EXISTS relevance_positive_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS relevance_negative_count INTEGER NOT NULL DEFAULT 0;

UPDATE public.landmarks
SET landmark_relevance_baseline = landmark_relevance
WHERE landmark_relevance_baseline IS NULL;

ALTER TABLE public.landmarks
  ALTER COLUMN landmark_relevance_baseline SET NOT NULL;

-- Keep the preserved baseline populated for landmarks imported after this migration.
CREATE OR REPLACE FUNCTION public.set_landmark_relevance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.landmark_relevance IS NULL THEN
    NEW.landmark_relevance := public.baseline_landmark_relevance(NEW.category);
  END IF;
  IF NEW.landmark_relevance_baseline IS NULL THEN
    NEW.landmark_relevance_baseline := NEW.landmark_relevance;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.user_landmark_preferences (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  osm_type TEXT NOT NULL,
  osm_id BIGINT NOT NULL,
  onboarding_familiar BOOLEAN NOT NULL DEFAULT FALSE,
  helpful_count INTEGER NOT NULL DEFAULT 0 CHECK (helpful_count >= 0),
  unhelpful_count INTEGER NOT NULL DEFAULT 0 CHECK (unhelpful_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, osm_type, osm_id),
  FOREIGN KEY (osm_type, osm_id)
    REFERENCES public.landmarks(osm_type, osm_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.user_landmark_onboarding (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency/audit ledger: replaying the same arrival feedback cannot inflate scores.
CREATE TABLE IF NOT EXISTS public.landmark_feedback_events (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feedback_id UUID NOT NULL,
  osm_type TEXT NOT NULL,
  osm_id BIGINT NOT NULL,
  helpful BOOLEAN NOT NULL,
  feedback_day DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, feedback_id, osm_type, osm_id),
  FOREIGN KEY (osm_type, osm_id)
    REFERENCES public.landmarks(osm_type, osm_id) ON DELETE CASCADE
);

ALTER TABLE public.landmark_feedback_events
  ADD COLUMN IF NOT EXISTS feedback_day DATE NOT NULL DEFAULT CURRENT_DATE;

-- A user contributes at most one vote per landmark per day, even if the
-- browser submits a fresh feedback ID repeatedly.
CREATE UNIQUE INDEX IF NOT EXISTS landmark_feedback_events_daily_unique
  ON public.landmark_feedback_events(user_id, osm_type, osm_id, feedback_day);

ALTER TABLE public.user_landmark_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_landmark_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landmark_feedback_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_landmark_preferences_self ON public.user_landmark_preferences;
CREATE POLICY user_landmark_preferences_self ON public.user_landmark_preferences
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_landmark_onboarding_self ON public.user_landmark_onboarding;
CREATE POLICY user_landmark_onboarding_self ON public.user_landmark_onboarding
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

REVOKE ALL ON public.user_landmark_preferences, public.user_landmark_onboarding,
  public.landmark_feedback_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_landmark_preferences, public.user_landmark_onboarding
  TO authenticated;
GRANT ALL ON public.user_landmark_preferences, public.user_landmark_onboarding,
  public.landmark_feedback_events TO service_role;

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
  selected_count INTEGER := 0;
  selected_type TEXT;
  selected_id BIGINT;
BEGIN
  IF jsonb_typeof(p_landmark_ids) <> 'array' OR jsonb_array_length(p_landmark_ids) <> 3 THEN
    RAISE EXCEPTION 'Exactly three landmarks must be selected';
  END IF;
  IF (
    SELECT COUNT(DISTINCT (value->>'osmType') || ':' || (value->>'osmId'))
    FROM jsonb_array_elements(p_landmark_ids)
  ) <> 3 THEN
    RAISE EXCEPTION 'Choose three distinct landmarks';
  END IF;

  -- Re-running onboarding replaces the familiarity set without erasing feedback history.
  UPDATE public.user_landmark_preferences
  SET onboarding_familiar = FALSE, updated_at = NOW()
  WHERE user_id = p_user_id AND onboarding_familiar = TRUE;

  FOR item IN SELECT value FROM jsonb_array_elements(p_landmark_ids)
  LOOP
    selected_type := item->>'osmType';
    selected_id := (item->>'osmId')::BIGINT;
    IF selected_type NOT IN ('node', 'way', 'relation') THEN
      RAISE EXCEPTION 'Invalid landmark type';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.landmarks
      WHERE osm_type = selected_type AND osm_id = selected_id
    ) THEN
      RAISE EXCEPTION 'Selected landmark does not exist';
    END IF;

    INSERT INTO public.user_landmark_preferences
      (user_id, osm_type, osm_id, onboarding_familiar, updated_at)
    VALUES (p_user_id, selected_type, selected_id, TRUE, NOW())
    ON CONFLICT (user_id, osm_type, osm_id)
    DO UPDATE SET onboarding_familiar = TRUE, updated_at = NOW();

    selected_count := selected_count + 1;
  END LOOP;

  IF selected_count <> 3 THEN
    RAISE EXCEPTION 'Exactly three distinct landmarks must be selected';
  END IF;

  INSERT INTO public.user_landmark_onboarding (user_id, completed_at)
  VALUES (p_user_id, NOW())
  ON CONFLICT (user_id) DO UPDATE SET completed_at = EXCLUDED.completed_at;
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
        relevance_negative_count = relevance_negative_count + CASE WHEN p_helpful THEN 0 ELSE 1 END,
        landmark_relevance = LEAST(1.0, GREATEST(0.0,
          (20.0 * landmark_relevance_baseline + relevance_positive_count + CASE WHEN p_helpful THEN 1 ELSE 0 END)
          / (20.0 + relevance_positive_count + relevance_negative_count + 1)
        )),
        updated_at = NOW()
    WHERE osm_type = selected_type AND osm_id = selected_id;

    applied_count := applied_count + 1;
  END LOOP;

  RETURN applied_count;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_landmark_onboarding(UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_landmark_feedback(UUID, UUID, JSONB, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_landmark_onboarding(UUID, JSONB)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.record_landmark_feedback(UUID, UUID, JSONB, BOOLEAN)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
