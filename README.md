# BolChaal MVP

BolChaal is a responsive, voice-first navigation prototype for Siddapura, Bengaluru. The repository is split into an independent Next.js frontend and Python FastAPI backend.

## Repository structure

```text
BolChaal/
├── frontend/                  # Next.js UI, microphone, map, and speech playback
├── backend/                   # FastAPI routes, integrations, and tests
├── docs/                      # Architecture and implementation documents
├── supabase-schema.sql        # Landmarks and places schema
├── supabase-fuzzy-search.sql  # Initial fuzzy-search functions
└── supabase-robust-search.sql # Token-aware fuzzy search and business aliases
```

The browser continues to call relative `/api/*` URLs. Next.js rewrites those requests to FastAPI using the server-only `BACKEND_URL` setting, so API credentials never enter the frontend bundle.

## Features

- Browser microphone capture with `MediaRecorder`
- Groq Whisper speech-to-text
- Groq-first intent extraction and narration with Ollama/Qwen fallback
- Supabase-first business and landmark lookup
- OpenStreetMap Nominatim search fallback
- OSRM route calculation and nearby-landmark enrichment
- Leaflet map with OpenStreetMap tiles
- Browser speech synthesis in Kannada, Hindi, or English when the device provides a compatible voice

## Requirements

- Python 3.11+
- Node.js 20.9+ (Node.js 22 LTS recommended)
- npm
- A Supabase project
- A Groq API key
- Ollama with a Qwen model for local LLM fallback

## 1. Configure Supabase

Create a Supabase project and run these files in its SQL Editor, in order:

1. `supabase-schema.sql`
2. `supabase-fuzzy-search.sql`
3. `supabase-robust-search.sql` (the latest search improvement; also safe to run again)

The prototype keeps only the `landmarks` and `places` tables. The robust-search migration adds an optional `aliases TEXT[]` column to `places`, while landmarks already have aliases. Add common local spellings and speech-to-text variants as aliases; token edit-distance matching is a fallback, not a substitute for curated aliases. The public client remains read-only.

Example alias maintenance:

```sql
UPDATE public.landmarks
SET aliases = ARRAY[
  'Siddharpura Bus Stop',
  'Siddapura Bus Stand',
  'Siddapura Bus Station'
]
WHERE name = 'Siddapura Bus Stop';

UPDATE public.places
SET aliases = ARRAY[
  'XYZ Medical Shop',
  'XYZ Medical Store',
  'XYZ Medikal'
]
WHERE name = 'XYZ Medical Store';
```

Use real variants heard in testing; do not add speculative aliases that could route a user to the wrong place.

## 2. Set up the FastAPI backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[test]"
Copy-Item .env.example .env
```

Fill in `backend/.env`:

```env
GROQ_API_KEY=gsk_your_key_here
GROQ_LLM_MODEL=openai/gpt-oss-20b
GROQ_STT_MODEL=whisper-large-v3-turbo
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
NOMINATIM_USER_AGENT=BolChaalPrototype/0.1 (developer contact: your-email@example.com)
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

Start the API:

```powershell
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

FastAPI is available at `http://localhost:8000`; `GET /health` returns its local health status.

## 3. Set up the Next.js frontend

In a second terminal:

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

The default `frontend/.env.local` is:

```env
BACKEND_URL=http://127.0.0.1:8000
```

Open `http://localhost:3000`. `BACKEND_URL` is read only by the Next.js server and must not be renamed to a `NEXT_PUBLIC_*` variable.

## 4. Configure Ollama fallback

Install Ollama, then run:

```powershell
ollama pull qwen3:4b
ollama serve
```

If the machine cannot comfortably run the 4B model, select a smaller Qwen model supported by Ollama and update `OLLAMA_MODEL` in `backend/.env`.

## API endpoints

- `GET /health` — dependency-free backend health check
- `POST /api/transcribe` — multipart form with `audio` and optional `language`
- `POST /api/understand` — JSON `{ "text": "...", "previousDestination": "..." }`
- `GET /api/destination?q=...&locality=...` — Supabase search with Nominatim fallback
- `POST /api/route` — JSON start and destination coordinates
- `POST /api/narrate` — route data and language for concise spoken directions

Interactive API documentation is available from FastAPI at `http://localhost:8000/docs`.

## Tests and builds

```powershell
cd backend
python -m pytest -v

cd ..\frontend
npm test
npm run build
```

Backend tests mock external services and do not spend API credits.

## Testing from a phone

Open the frontend using the computer's LAN address, for example `http://192.168.1.10:3000`. Browser microphone and geolocation access generally require HTTPS outside `localhost`, so use a trusted HTTPS development tunnel or local HTTPS setup. The phone talks to Next.js; Next.js proxies API requests to FastAPI on the computer.

## Prototype limitations

1. This is not production turn-by-turn navigation. Continuous GPS progress, off-route detection, rerouting, and turn timing are not implemented.
2. Browser speech synthesis depends on installed device voices; Kannada or Hindi may not be available.
3. Groq failures fall back to the configured local Ollama instance. A deployed backend cannot reach Ollama running only on a developer laptop unless networking is configured accordingly.
4. Public Nominatim and OSRM endpoints have usage limits and are not production infrastructure.
5. Destination ambiguity asks the user to clarify rather than choosing silently.
6. Automatic voice activity detection and always-on listening are intentionally deferred.
