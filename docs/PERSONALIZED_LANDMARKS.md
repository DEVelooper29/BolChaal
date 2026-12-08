# Personalized landmark ranking

Apply `supabase/migrations/202612080001_personalized_landmark_preferences.sql` followed by `supabase/migrations/202612080003_quick_landmark_onboarding.sql` after the existing landmark relevance migrations.

## Behaviour

- The signed-in user can provide three familiar landmark names by voice or typing. The backend automatically saves the highest-ranked catalog match for each name; unmatched names are silently ignored and duplicate matches are saved once.
- `public.user_landmark_preferences` is the only user-specific landmark table. It stores per-landmark familiarity and helpful/unhelpful feedback counts. There is no onboarding-completion table or completion flag.
- If at least one landmark matches, its preference row is also the signal that familiar landmarks have been supplied. If none match, no row is created; onboarding may be offered again on a later sign-in. This is the deliberate trade-off of not persisting completion state.
- After arrival, the user can rate the landmarks that were reached along the route. Feedback is stored in the same preference table, with an idempotency ledger keyed by user, feedback ID and landmark.
- Global `landmark_relevance` is recalculated from its preserved baseline plus accumulated feedback and familiarity. A prior strength of 20 keeps one trip's binary feedback from moving the global score too aggressively.

## Personal score

The preference endpoint returns a bounded additive adjustment for each landmark:

```text
familiarity = 0.15 when selected as a familiar landmark, otherwise 0
navigation_signal = 0.08 * (helpful_count - unhelpful_count)
personal_bonus = clamp(familiarity + navigation_signal, -0.15, 0.20)
```

The backend adds this adjustment to the existing route-landmark ranking score. It does not overwrite the global relevance value. The existing 65% relevance, 20% route proximity and 15% maneuver proximity components remain intact; the personal adjustment is a separate bounded bonus.

## Latency design

The frontend requests `GET /api/landmark-preferences` once after sign-in and keeps the resulting small ID-to-score map in memory. It sends the snapshot only with route-creating and travel-mode-change turns, not with location/progress updates. The agent forwards it to `POST /api/routes/landmarks`; ranking uses an in-memory dictionary lookup and makes no database request per candidate.

If preference loading fails, the map stays empty and the existing global-only ranking continues.

## Authenticated API

- `GET /api/landmark-preferences`: current user's personal landmark scores.
- `GET /api/landmark-preferences/search?q=...`: search curated landmarks.
- `POST /api/landmark-preferences/onboarding`: save up to three matched landmark IDs through name matching.
- `POST /api/navigation/landmark-feedback`: record an arrival feedback event for 1–30 reached landmark IDs.

All write endpoints derive the user ID from the verified Supabase bearer token. The browser cannot write global relevance directly; service-role-only SQL functions perform the updates.
