# BolChaal authentication-only rollout

PR #1 adds backend Supabase identity verification at GET /api/auth/me. PR #2 adds the sign-in overlay, Google OAuth, optional phone OTP, persisted login and logout. Neither depends on PR #3. No application SQL migration is required. Existing guest navigation, speech and SQLite agent behavior are unchanged. The agent is not an authenticated service in this scope; do not treat login as protecting existing public navigation endpoints.

## Supabase and deployment

Enable Google in Authentication > Providers with the Google web OAuth client ID and secret. In Google Cloud, authorize the exact Supabase callback URL shown by the provider. In Supabase Authentication > URL Configuration, set Site URL to the deployed private frontend and add its exact root URL plus http://localhost:3000/ for local testing. Keep anonymous sign-in disabled (guest use does not create a Supabase user). Enable phone auth and an SMS provider only if enabling the optional phone feature.

Frontend build-time variables: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, NEXT_PUBLIC_ENABLE_PHONE_OTP=false; BACKEND_URL and AGENT_URL must point to the intended services, not the public hackathon deployment. Backend: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (same project; existing landmark credentials remain unchanged). No agent env changes. Docker build arguments support the frontend auth variables; set them before rebuilding. Public keys only in frontend; never use a service-role key or OAuth secret there.

## Validation before merge

Use Node.js 22 or newer (matching the Docker image). Run npm ci in frontend, then npm test, npm run typecheck and npm run build. Run the backend test suite. Verify Google login, refresh persistence, logout, guest navigation, separate agent session IDs across account switches, and GET /api/auth/me returning 401 without a valid access token and the correct id with one. The lockfile was updated with verified npm registry metadata; dependency installation and runtime tests could not be executed in the editing environment and remain required. Do not apply the earlier onboarding migration.
