<<<<<<< HEAD
# BolChaal MVP

A responsive, voice-first navigation web prototype for Siddapura, Bengaluru.

## Included in this prototype

- Next.js responsive web UI for laptop and mobile browsers.
- Browser microphone capture using `MediaRecorder`.
- Groq Whisper speech-to-text endpoint.
- Groq-first intent extraction and route narration, with local Qwen through Ollama as fallback.
- Supabase-first place/landmark lookup.
- OpenStreetMap Nominatim fallback when Supabase has no match.
- OSRM route calculation and basic route-nearby landmark enrichment.
- Map display with Leaflet and OpenStreetMap tiles.
- Browser speech synthesis for spoken response (voice availability depends on device/browser).
- Only two database tables: `landmarks` and `places`. No auth or profile tables.

## Important prototype limitations

1. This is a first runnable MVP, not production-ready turn-by-turn navigation. It calculates a route and speaks an initial summary; continuous GPS progress, off-route detection, rerouting, turn-by-turn timing, and robust voice interruption are not implemented yet.
2. Browser speech synthesis may not have a Kannada voice installed. A dedicated Indic-TTS service/model still needs to be installed and integrated for consistent Kannada/Hindi output.
3. Groq handles transcription and text generation when available. When Groq is rate-limited, out of quota, unavailable, or returns unusable output, intent extraction and narration fall back to Ollama.
4. Ollama must be running on the same machine/network environment as the Next.js backend. A publicly deployed Next.js server cannot access your personal laptop's `localhost`.
5. Public Nominatim and OSRM demo endpoints have usage policies and are not unlimited production services. For real public use, host or choose suitable geocoding/routing services.
6. Public read-only Supabase policies are used for the prototype. Do not add public write permissions for business registration without abuse protection and validation.
7. The app asks users to stop recording manually. Automatic voice activity detection and always-on listening are intentionally deferred.

## Requirements

- Node.js 20.9+ (Node.js 22 LTS recommended)
- npm
- Supabase project
- Groq API key
- Ollama installed locally

## 1. Install dependencies

```bash
npm install
```

## 2. Configure Supabase

1. Create a Supabase project.
2. Open **SQL Editor** and run `supabase-schema.sql`.
   If the schema was already applied, run this grant in SQL Editor so the app's public read-only API can search the tables:

   ```sql
   grant usage on schema public to anon, authenticated;
   grant select on table public.landmarks, public.places to anon, authenticated;
   ```

3. Add a few real landmarks in Siddapura to `landmarks` and a few known businesses to `places`.
4. Copy the Project URL and anon/public key from Project Settings → API.

Example seed (replace coordinates with verified coordinates; do not use these as real navigation data):

```sql
insert into public.landmarks (name, aliases, category, latitude, longitude)
values ('Example Temple', array['Local Temple Name'], 'temple', 12.9352, 77.6101);
```

## 3. Configure Groq

1. Create an API key in the Groq console.
2. Copy `.env.example` to `.env.local`.
3. Set `GROQ_API_KEY`.

## 4. Install and start Qwen locally

Install Ollama from https://ollama.com/download, then run:

```bash
ollama pull qwen3:4b
ollama serve
```

In another terminal, verify the model:

```bash
ollama run qwen3:4b
```

If your hardware cannot comfortably run 4B, try a smaller Qwen model supported by Ollama and update `OLLAMA_MODEL` in `.env.local`.

## 5. Environment file

Copy `.env.example` to `.env.local` and fill in:

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
GROQ_API_KEY=gsk_your_key_here
GROQ_LLM_MODEL=openai/gpt-oss-20b
GROQ_STT_MODEL=whisper-large-v3-turbo
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
NOMINATIM_USER_AGENT=BolChaalPrototype/0.1 (developer contact: your-email@example.com)
```

Never expose a Groq key or Supabase service-role key through a `NEXT_PUBLIC_` variable. This project does not need the Supabase service-role key.

## 6. Run the web app

```bash
npm run dev
```

Open http://localhost:3000.

### Test from a phone on the same Wi-Fi

- Find your laptop's local IP address (for example, `192.168.1.10`).
- Open `http://192.168.1.10:3000` on the phone.
- Browser microphone and geolocation permissions generally require a secure context (HTTPS), with localhost treated specially. A plain LAN HTTP address may block microphone/location access. Use a trusted HTTPS development tunnel or local HTTPS setup for phone testing.
- The phone's requests reach the Next.js backend on the laptop. Ollama remains on the laptop.

## API endpoints

- `POST /api/transcribe` — multipart form with `audio` and optional `language`.
- `POST /api/understand` — JSON `{ "text": "...", "previousDestination": "..." }`.
- `GET /api/destination?q=...&locality=...` — searches Supabase, then Nominatim.
- `POST /api/narrate` — JSON route summary; asks local Qwen to verbalize verified route data in the selected language.
- `POST /api/route` — JSON `{ "start": {"latitude": ..., "longitude": ...}, "destination": {"latitude": ..., "longitude": ...} }`.

## Next implementation milestones

1. Add continuous GPS tracking and route-progress matching.
2. Add safe disambiguation flow for multiple destination matches (voice question + spoken choice selection).
3. Integrate a local/hosted Indic-TTS endpoint for consistent Kannada and Hindi voices.
4. Add voice-based business registration with server-side validation and protected write access.
5. Improve destination lookup with aliases, category filters, and geospatial locality constraints.
6. Replace public demo routing/geocoding endpoints before public launch.
