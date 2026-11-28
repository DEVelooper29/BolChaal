# BolChaal MVP

BolChaal is a responsive, voice-first navigation prototype for Siddapura, Bengaluru. The repository is split into an independent Next.js frontend and Python FastAPI backend.

## Repository structure

\`\`\`text
BolChaal/
├── frontend/                            # Next.js UI, microphone, map, and speech playback
├── backend/                             # FastAPI routes, integrations, and tests
├── docs/                                # Architecture and implementation documents
├── supabase-schema.sql                  # Fresh-install single places table
├── supabase-single-places-migration.sql # Existing two-table database migration
├── supabase-robust-search.sql           # Token-aware fuzzy search for unified places
└── supabase-seed-siddapura.sql          # Illustrative Siddapura demo data
\`\`\`

The browser calls relative \`/api/*\` URLs. Next.js rewrites those requests to FastAPI using the server-only \`BACKEND_URL\` setting, so API credentials never enter the frontend bundle.

## Data model

BolChaal uses one table: \`public.places\`. Businesses, public facilities, transit stops, and navigation reference points are all place records. The old \`landmarks\` table and the owner-entered \`landmark_id\` / \`landmark_relation\` association have been removed.

| Column | Purpose |
|---|---|
| \`name\` | Searchable place name |
| \`aliases\` | Curated local-name, spelling, and speech-recognition variants |
| \`category\` | Type of place, such as \`bus_stop\`, \`temple\`, \`shop\`, or \`pharmacy\` |
| \`description\` | Optional human-readable description |
| \`latitude\`, \`longitude\` | Destination coordinates |
| \`landmark_relevance\` | Curated weight from 0.0 to 1.0 indicating usefulness as a spoken navigation reference |

A high \`landmark_relevance\` does not make a place a better destination-name match. It means the place is more useful for orienting someone during a journey. These weights are managed by the BolChaal data/administration workflow, not supplied by shop owners. Ordinary businesses can have a low weight; prominent bus stops, junctions, schools, parks, or public facilities can have a high weight.

## Features

- Browser microphone capture with \`MediaRecorder\`
- Groq Whisper speech-to-text
- Groq-first intent extraction and narration with Ollama/Qwen fallback
- One-table Supabase destination lookup with typo-tolerant matching
- Curated aliases for local spellings and speech-recognition variants
- Landmark-relevance-based reference points along a route
- OpenStreetMap Nominatim search fallback
- OSRM route calculation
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

### New Supabase project

Run these files in the Supabase SQL Editor, in order:

1. \`supabase-schema.sql\`
2. \`supabase-robust-search.sql\`
3. \`supabase-seed-siddapura.sql\` (optional demo records)

### Existing BolChaal project with both old tables

Back up the database first. Then run:

1. \`supabase-single-places-migration.sql\` to copy old landmark records into \`places\`, remove the owner-entered relationship fields, and drop the old \`landmarks\` table.
2. \`supabase-robust-search.sql\` to install the unified search RPC.
3. \`supabase-seed-siddapura.sql\` only if you want the additional demo rows.

Do not run the fresh-install schema over an existing database as a substitute for the migration. The migration preserves existing place records and copies old landmark aliases into the shared \`places.aliases\` field. It does not geocode or validate existing coordinates.

The Siddapura seed records are illustrative placeholders with clustered coordinates, not a verified map survey. Replace them with GPS-verified local data before relying on them for real navigation. The public client remains read-only; place data and relevance weights should be edited through a protected administrative workflow.

Example of maintaining aliases and relevance in an administrative SQL session:

\`\`\`sql
UPDATE public.places
SET
  aliases = ARRAY['Siddharpura Bus Stop', 'Siddapura Bus Stand'],
  landmark_relevance = 1.0
WHERE name = 'Siddapura Bus Stop';
\`\`\`

## 2. Set up the FastAPI backend

\`\`\`powershell
cd backend
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install -e ".[test]"
Copy-Item .env.example .env
\`\`\`

Fill in \`backend/.env\`:

\`\`\`env
GROQ_API_KEY=gsk_your_key_here
GROQ_LLM_MODEL=openai/gpt-oss-20b
GROQ_STT_MODEL=whisper-large-v3-turbo
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
NOMINATIM_USER_AGENT=BolChaalPrototype/0.1 (developer contact: your-email@example.com)
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
\`\`\`

Start the API:

\`\`\`powershell
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
\`\`\`

FastAPI is available at \`http://localhost:8000\`; \`GET /health\` returns its local health status.

## 3. Set up the Next.js frontend

In a second terminal:

\`\`\`powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
\`\`\`

The default \`frontend/.env.local\` is:

\`\`\`env
BACKEND_URL=http://127.0.0.1:8000
\`\`\`

Open \`http://localhost:3000\`. \`BACKEND_URL\` is read only by the Next.js server and must not be renamed to a \`NEXT_PUBLIC_*\` variable.

## 4. Configure Ollama fallback

Install Ollama, then run:

\`\`\`powershell
ollama pull qwen3:4b
ollama serve
\`\`\`

If the machine cannot comfortably run the 4B model, select a smaller Qwen model supported by Ollama and update \`OLLAMA_MODEL\` in \`backend/.env\`.

## API endpoints

- \`GET /health\` — dependency-free backend health check
- \`POST /api/transcribe\` — multipart form with \`audio\` and optional \`language\`
- \`POST /api/understand\` — JSON \`{ "text": "...", "previousDestination": "..." }\`
- \`GET /api/destination?q=...&locality=...\` — unified Supabase place search with Nominatim fallback
- \`POST /api/route\` — JSON start and destination coordinates
- \`POST /api/narrate\` — route data and language for concise spoken directions

Interactive API documentation is available from FastAPI at \`http://localhost:8000/docs\`.

## Tests and builds

\`\`\`powershell
cd backend
python -m pytest -v

cd ..\\frontend
npm test
npm run build
\`\`\`

Backend tests mock external services and do not spend API credits.

## Testing from a phone

Open the frontend using the computer's LAN address, for example \`http://192.168.1.10:3000\`. Browser microphone and geolocation access generally require HTTPS outside \`localhost\`, so use a trusted HTTPS development tunnel or local HTTPS setup. The phone talks to Next.js; Next.js proxies API requests to FastAPI on the computer.

## Prototype limitations

1. This is not production turn-by-turn navigation. Continuous GPS progress, off-route detection, rerouting, and turn timing are not implemented.
2. Browser speech synthesis depends on installed device voices; Kannada or Hindi may not be available.
3. Groq failures fall back to the configured local Ollama instance. A deployed backend cannot reach Ollama running only on a developer laptop unless networking is configured accordingly.
4. Public Nominatim and OSRM endpoints have usage limits and are not production infrastructure.
5. Destination ambiguity asks the user to clarify rather than choosing silently.
6. Automatic voice activity detection and always-on listening are intentionally deferred.
