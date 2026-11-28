# BolChaal MVP

BolChaal is a responsive, voice-first navigation prototype for Siddapura, Bengaluru. The repository is split into an Next.js frontend, Python FastAPI backend, and LangGraph agent.

## Repository structure

```text
BolChaal/
├── frontend/                            # Next.js UI, microphone, map, and speech playback
├── agent/                               # Conversation, tool calls, and checkpointing
├── backend/                             # FastAPI routes, integrations, and tests
├── docs/                                # Architecture and implementation documents
├── supabase/migrations/                 # Versioned PostGIS landmark schema/RPC
├── supabase-schema.sql                  # Destination-search places table
├── supabase-single-places-migration.sql # Deprecated; blocked destructive migration
├── supabase-robust-search.sql           # Token-aware fuzzy search for unified places
└── supabase-seed-siddapura.sql          # Illustrative Siddapura demo data
```

Next.js proxies `/api/*` to FastAPI using `BACKEND_URL` and `/agent/*` to LangGraph using `AGENT_URL`. The browser sends recordings to FastAPI for transcription and sends text to the agent for conversation and navigation.

## Data model

BolChaal deliberately has two data paths:

- `public.places` supports destination-name search. It remains available through the restricted anonymous Supabase client.
- `public.landmarks` is the authoritative source for navigation landmarks. Runtime routing calls the protected PostGIS `get_route_landmarks` RPC with the actual OSRM LineString; it never scans `places` or calls Overpass.

Overpass is an offline administrative ingestion source only. Local ingestion/testing utilities under `backend/scripts/` and generated landmark JSON are ignored by Git and are not required to run the application.

| Column | Purpose |
|---|---|
| `name` | Searchable place name |
| `aliases` | Curated local-name, spelling, and speech-recognition variants |
| `category` | Type of place, such as `bus_stop`, `temple`, `shop`, or `pharmacy` |
| `description` | Optional human-readable description |
| `latitude`, `longitude` | Destination coordinates |
| `landmark_relevance` | Legacy destination metadata; not used for route landmark retrieval |

## Features

- Browser microphone capture with `MediaRecorder`
- Groq Whisper speech-to-text
- Groq-first intent extraction and narration with Ollama/Qwen fallback
- One-table Supabase destination lookup with typo-tolerant matching
- Curated aliases for local spellings and speech-recognition variants
- PostGIS corridor-based landmarks in route travel order
- OpenStreetMap Nominatim search fallback
- OSRM route calculation
- MapLibre GL JS map with OpenFreeMap vector tiles
- Shared-context Three.js vehicle rendering with OpenFreeMap 3D building extrusions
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

1. `supabase-schema.sql`
2. `supabase-robust-search.sql`
3. `supabase-agent-search.sql`
4. `supabase-seed-siddapura.sql` (optional demo records)

An existing curated catalog only needs `supabase-agent-search.sql` if the scored RPC has not already been installed.

### Navigation landmark schema

Run `supabase/migrations/202611280001_navigation_landmarks.sql` manually in the Supabase SQL Editor. It is non-destructive, preserves existing compatible records, enables PostGIS, validates the expected schema, creates the generated geography column and GiST index, enables RLS, and restricts the route RPC to `service_role`.

The migration is safe to re-run against a compatible schema. If an existing `landmarks` table is incompatible, it raises a clear error rather than dropping or rewriting data. Do not run `supabase-single-places-migration.sql`; it is retained only as historical context and now fails immediately because its old behavior would drop the authoritative table. Back up the database before any manual schema work.

The Siddapura seed records are illustrative placeholders with clustered coordinates, not a verified map survey. Replace them with GPS-verified local data before relying on them for real navigation. The public client remains read-only; place data and relevance weights should be edited through a protected administrative workflow.

Example of maintaining aliases and relevance in an administrative SQL session:

```sql
UPDATE public.places
SET
  aliases = ARRAY['Siddharpura Bus Stop', 'Siddapura Bus Stand'],
  landmark_relevance = 1.0
WHERE name = 'Siddapura Bus Stop';
```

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
SUPABASE_SECRET_KEY=YOUR_SUPABASE_SECRET_KEY
SUPABASE_SERVICE_ROLE_KEY=
LANDMARK_CORRIDOR_METERS=50
MAX_ROUTE_LANDMARKS=2000
OSRM_BASE_URL=https://router.project-osrm.org
NOMINATIM_USER_AGENT=BolChaalPrototype/0.1 (developer contact: your-email@example.com)
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

`SUPABASE_SECRET_KEY` is preferred for the protected landmark RPC. `SUPABASE_SERVICE_ROLE_KEY` is supported as a legacy fallback. Both are backend-only secrets and must never use a `NEXT_PUBLIC_` prefix or be committed. The anonymous client remains separate and is used for the agent’s curated place search, discovery, and landmark lookup. The privileged client reads the imported landmark table and runs the PostGIS corridor RPC.

Start the API:

```powershell
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

FastAPI is available at `http://localhost:8000`; `GET /health` returns its local health status.

## 3. Start the LangGraph agent

In a separate terminal from the repository root:

```powershell
cd agent
uv sync
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set GROQ_API_KEY in agent/.env before starting.
uv run uvicorn bolchaal_agent.main:app --host 127.0.0.1 --port 8001
```

The agent stores conversation and route checkpoints in `agent/bolchaal.sqlite3` by default. Use one worker for this local database. Add `--log-level debug` to inspect full request and response payloads, including transcripts and coordinates.

## 4. Set up the Next.js frontend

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
AGENT_URL=http://127.0.0.1:8001
```

Open `http://localhost:3000`. `BACKEND_URL` is read only by the Next.js server and must not be renamed to a `NEXT_PUBLIC_*` variable.

### Third-person navigation development controls

During development, start a simulated navigation route and open **Chase tune**. It adjusts pitch, zoom, vehicle screen position, vehicle scale/yaw, camera and bearing lookahead, heading/camera smoothing, and transition duration without changing GPS simulation or navigation state. The panel reports FPS, heading, route position, distance, and camera state, and can reset all values to defaults. These controls are omitted from production builds.

The vehicle is rendered by a Three.js custom layer inside MapLibre's WebGL canvas; it is not a separate overlay. A single frame controller interpolates the navigation engine's distance snapshots and updates both the vehicle pose and chase camera. Manual drag, rotate, pitch, or zoom suspends camera following until **Recenter** is pressed. Its local model is `frontend/public/models/vehicle/low-poly-city-car.glb`, with provenance and CC0 terms documented beside it in `LICENSE.md`. A procedural vehicle is shown only while the GLB loads. If the model or shared renderer fails, BolChaal restores the existing 2D current-location marker.

## 5. Configure Ollama fallback

Install Ollama, then run:

```powershell
ollama pull qwen3:4b
ollama serve
```

If the machine cannot comfortably run the 4B model, select a smaller Qwen model supported by Ollama and update `OLLAMA_MODEL` in the environment file for the service using it.

## API endpoints

- `GET /health` — dependency-free backend health check
- `POST /api/transcribe` — multipart form with `audio` and optional `language`
- `POST /api/understand` — JSON `{ "text": "...", "previousDestination": "..." }`
- `GET /api/destination?q=...` searches the imported Supabase landmark catalog.
- `GET /api/places/search` returns scored candidates for the agent. It checks the curated catalog, tries imported landmarks for weak or empty local matches when configured, and supports explicit Nominatim lookup.
- `POST /api/places/discover` lists nearby catalogued destinations.
- `POST /api/places/nearby-landmarks` adds references to destination choices.
- `POST /api/routes` computes the agent's route. `POST /api/routes/landmarks` enriches that geometry using curated places and available PostGIS landmarks.
- `POST /agent/turn` is the browser's conversation and navigation endpoint.
- `POST /api/route` — navigation-ready OSRM route plus maneuvers, cumulative geometry distances, snapped endpoints, and PostGIS landmarks
- `POST /api/narrate` — route data and language for concise spoken directions

Interactive API documentation is available from FastAPI at `http://localhost:8000/docs`.

Example Bengaluru route request:

```powershell
$body = @{
  start = @{ latitude = 12.93315; longitude = 77.71495 }
  destination = @{ latitude = 12.93520; longitude = 77.62450 }
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/route -ContentType application/json -Body $body
```

The route response retains `distanceMeters`, `durationSeconds`, `geometry`, `steps`, `landmarks`, and `attribution`. It additionally returns `routeId`, `cumulativeDistances` (one value per geometry point), `geometryLengthMeters`, `snappedStart`, `snappedDestination`, and `landmarkStatus`. Steps include stable indexes, maneuver coordinates/bearings, road metadata, and cumulative route distance/duration. Landmark OSM IDs are serialized as strings and include stable IDs such as `node:123`, aliases, coordinates, route distance, corridor distance, and PostGIS progress.

`landmarkStatus` is `available`, `unavailable`, or `truncated`. A missing/failed privileged Supabase client returns the valid OSRM route with an empty landmark list and `unavailable`; it does not fail routing. `truncated` means the explicit `MAX_ROUTE_LANDMARKS` safety limit was reached.

## Tests and builds

```powershell
cd backend
python -m pytest -v

cd ..\agent
uv run pytest -q

cd ..\frontend
npm test
npm run build
```

Backend tests mock external services and do not spend API credits.

## Testing from a phone

Open the frontend using the computer's LAN address, for example `http://192.168.1.10:3000`. Browser microphone and geolocation access generally require HTTPS outside `localhost`, so use a trusted HTTPS development tunnel or local HTTPS setup. The phone talks to Next.js; Next.js proxies API requests to FastAPI on the computer.

## Prototype limitations

1. This is not production turn-by-turn navigation. Continuous GPS progress, off-route detection, rerouting, and turn timing are intentionally deferred to Phase 2.
2. Browser speech synthesis depends on installed device voices; Kannada or Hindi may not be available.
3. Groq failures fall back to the configured local Ollama instance. A deployed backend cannot reach Ollama running only on a developer laptop unless networking is configured accordingly.
4. Public Nominatim and OSRM endpoints have usage limits and are not production infrastructure.
5. Destination ambiguity asks the user to clarify rather than choosing silently.
6. Automatic voice activity detection and always-on listening are intentionally deferred.
7. Landmark coverage depends on the completed offline ingestion area and may be incomplete.
8. Landmark distance along the route uses a local segment projection over the returned geometry. It is suitable for progress ordering but remains an approximation; left/right classification is intentionally reported as `near route`.
9. Camera placement uses MapLibre's center, bearing, pitch, zoom, and padding APIs; terrain-aware suspension, collision-aware camera motion, and a fixed screen-space anchor are limited by MapLibre's public camera API and are not implemented.
