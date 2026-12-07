# BolChaal developer guide

BolChaal is a responsive, voice-first navigation prototype for Siddapura, Bengaluru. The repository is split into a Next.js frontend, Python FastAPI backend, and LangGraph agent.

## Docker quick start (no API keys or .env files)

Install and start Docker Desktop (or Docker Engine with Compose v2), then run:

```sh
git clone https://github.com/DEVelooper29/BolChaal.git
cd BolChaal
docker compose up --build -d
```

Open http://localhost:3000. Simulation is enabled. The default Docker setup runs the frontend locally and uses the hosted Render backend and agent; internet access and working hosted services are required. Render may cold-start on the first request.

Stop with `docker compose down`. Inspect logs with `docker compose logs -f`.

For full local development (frontend, backend and agent), configure `backend/.env` and `agent/.env` with your own credentials, then run:

```sh
docker compose -f docker-compose.local.yml up --build -d
```

Stop the local stack with `docker compose -f docker-compose.local.yml down` before switching modes. See [Docker quick start](../DOCKER-QUICKSTART.md) for details.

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

Navigation uses the imported `public.landmarks` catalog for destination search, nearby discovery, clarification, and route checkpoints. Every landmark is identified by its OSM type and ID, such as `node:12345`. The protected PostGIS `get_route_landmarks` RPC finds checkpoints along the OSRM route. The older `places` table and its SQL files are retained for existing installations.

Overpass is an offline administrative ingestion source only. Local ingestion/testing utilities under `backend/scripts/` and generated landmark JSON are ignored by Git and are not required to run the application.

| Column | Purpose |
|---|---|
| `name` | Searchable place name |
| `aliases` | Curated local-name, spelling, and speech-recognition variants |
| `category` | Type of place, such as `bus_stop`, `temple`, `shop`, or `pharmacy` |
| `latitude`, `longitude` | Destination coordinates |
| `osm_type`, `osm_id` | Stable identity for a node, way, or relation |

## Implementation features

- Browser microphone capture with `MediaRecorder`
- Groq Whisper speech-to-text
- Groq-first intent extraction and narration with Ollama/Qwen fallback
- One-table Supabase destination lookup with typo-tolerant matching
- Curated aliases for local spellings and speech-recognition variants
- PostGIS corridor-based landmarks in route travel order
- OSRM route calculation
- Shared live-GPS and simulated navigation progress with landmark checkpoint cues
- Natural, event-driven voice updates for every maneuver, next/approaching landmark cues, off-route warnings, and arrival
- Trip-aware conversation about the destination, nearby reference points, and distance to the next landmark
- MapLibre GL JS map with OpenFreeMap vector tiles
- Shared-context Three.js vehicle rendering with OpenFreeMap 3D building extrusions
- Runtime language catalogue covering English and all 22 Eighth Schedule languages, with per-capability rollout gates
- Browser speech synthesis in Gujarati, Kannada, Hindi, or English when the device provides a compatible voice

## Language support and rollout

The backend exposes `GET /api/languages` as the canonical language catalogue. Each entry includes its display name, native-script label, language code, locale, script, transcription hint, and capability status.

English, Hindi, Kannada, and Gujarati are currently selectable. The other 19 Eighth Schedule languages are catalogued but remain disabled until their speech recognition, intent extraction, destination-name handling, navigation responses, and text-to-speech behavior have been validated. A catalogue entry does not imply that every provider supports that language.

Gujarati uses the same speech and agent pipeline as Hindi and Kannada. The backend sends the Whisper language hint `gu`, the browser voice locale is `gu-IN`, and the existing BHASHINI TTS adapter requests language code `gu` when server-side synthesis is configured. Browser playback still depends on an installed Gujarati voice; a configured BHASHINI pipeline must expose Gujarati TTS for server-side playback.

The frontend reads this catalogue at runtime. Its bundled English/Hindi/Kannada/Gujarati catalogue is only a fallback if the API is temporarily unavailable. The selected language's transcription code and browser speech locale are read from the same catalogue rather than maintained as separate hardcoded maps.

When promoting a planned language:
1. Validate the language's Whisper transcription quality and its ISO-639-1 language hint (where one exists). Groq documents the language hint as ISO-639-1; languages without such a two-letter code should not be passed as an invented code.
2. Add or curate local-script and Romanized place-name aliases, and verify transliteration against the imported landmark catalog.
3. Review intent extraction, clarification, route and navigation messages with a fluent speaker.
4. Verify text-to-speech voices on target browsers/devices or integrate a server-side TTS provider.
5. Change the capability flags and `enabled` gate in `backend/app/languages.py`, and add regression tests before making the language selectable.

The agent accepts the complete catalogue of language names so that future promotions do not require changing the turn model. Gujarati intent replies, route narration, and live navigation cues use the selected language. Static fallback messages for Gujarati are localized through the LLM; their phrasing and pronunciation should still be reviewed with a fluent speaker before production use.

## Requirements

- Python 3.11+
- Node.js 20.9+ (Node.js 22 LTS recommended)
- npm
- A Supabase project
- A Groq API key
- Ollama with a Qwen model for local LLM fallback

## 1. Configure Supabase

### Navigation landmark schema

Run `supabase/migrations/202611280001_navigation_landmarks.sql` manually in the Supabase SQL Editor. It is non-destructive, preserves existing compatible records, enables PostGIS, validates the expected schema, creates the generated geography column and GiST index, enables RLS, and restricts the route RPC to `service_role`.

The migration is safe to re-run against a compatible schema. If an existing `landmarks` table is incompatible, it raises a clear error rather than dropping or rewriting data. Do not run `supabase-single-places-migration.sql`; it is retained only as historical context and now fails immediately because its old behavior would drop the authoritative table. Back up the database before any manual schema work.

Populate `public.landmarks` with the imported OpenStreetMap catalog used by main. The migration sets up the schema and RPC. Imported data determines which places are available for search and discovery.

Apply the later [vector search migration](../supabase/migrations/202612060002_landmark_vector_search.sql) and [relevance-aware route migration](../supabase/migrations/202612060003_relevance_aware_route_landmarks.sql) as documented in [semantic search](SEMANTIC_SEARCH_SETUP.md) and [landmark relevance](LANDMARK_RELEVANCE_SETUP.md). Hybrid search additionally requires model-compatible backfilled embeddings.

## 2. Set up the FastAPI backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[test]"
# Install the optional, key-free local Gujarati ONNX TTS runtime.
python -m pip install "numpy>=1.26,<3" "onnxruntime>=1.20,<2" "huggingface_hub>=0.26,<2"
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
SUPABASE_SECRET_KEY=YOUR_SUPABASE_SECRET_KEY
SUPABASE_SERVICE_ROLE_KEY=
LANDMARK_CORRIDOR_METERS=50
MAX_ROUTE_LANDMARKS=2000
OSRM_BASE_URL=https://router.project-osrm.org
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

`SUPABASE_SECRET_KEY` is preferred for the protected landmark RPC. `SUPABASE_SERVICE_ROLE_KEY` is supported as a legacy fallback. Both are backend-only secrets and must never use a `NEXT_PUBLIC_` prefix or be committed. The backend uses this client to read the imported table and run the PostGIS corridor RPC. When the client is missing, search and discovery return HTTP 503, and routing can still return OSRM geometry with landmark status `unavailable`.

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

The agent stores conversation and route checkpoints in `agent/bolchaal.sqlite3` by default. Use one worker for this local database. Debug logs can contain transcripts and coordinates. Use INFO for performance benchmarking; never publish raw logs.

## 4. Set up the Next.js frontend

In a separate terminal:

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
NEXT_PUBLIC_ENABLE_SIMULATION=false
NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS=10000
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
- `GET /api/places/search` returns scored candidates for the agent. It shares normalization, fuzzy matching and selection rules with `/api/destination`. It returns the same ranked candidates and their scores. The agent asks the user to choose when the backend returns multiple candidates.
- `POST /api/places/discover` lists nearby catalogued destinations.
- `POST /api/places/nearby-landmarks` adds references to destination choices.
- `POST /api/routes` computes the agent's route. `POST /api/routes/landmarks` enriches that geometry using the same PostGIS service as `/api/route`, associates eligible landmarks with route maneuvers, and keeps one stable checkpoint per configurable route-distance cluster (`AGENT_LANDMARK_CLUSTER_METERS`, default 120 m). The richer `/api/route` map response remains unclustered.
- `POST /agent/turn` is the browser's conversation and navigation endpoint.
- `POST /api/navigation/progress` projects a live or simulated location onto the route and returns the next meaningful navigation event. The agent owns session progress and spoken narration.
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

## Performance and authentication

See [authentication setup](auth-integration.md), [performance baseline](PERFORMANCE_BASELINE.md), and [optimization pass](PERFORMANCE_OPTIMIZATIONS.md) for optional features and reproducible measurement instructions. Sign-in is optional and does not protect all existing navigation endpoints.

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

1. Live GPS progress and off-route detection are prototype-grade. The app does not recalculate a route after deviation, operate in the background, or replace a safety-certified navigation product.
2. Browser speech synthesis depends on installed device voices; Gujarati, Kannada, or Hindi may not be available. Configure BHASHINI TTS with a pipeline that exposes the requested language for server-side speech output.
3. Groq failures fall back to the configured local Ollama instance. A deployed backend cannot reach Ollama running only on a developer laptop unless networking is configured accordingly.
4. The public OSRM endpoint has usage limits. Configure a routing service with the required capacity for deployment.
5. Destination ambiguity asks the user to clarify rather than choosing silently.
6. Automatic voice activity detection and always-on listening are intentionally deferred.
7. Landmark coverage depends on the completed offline ingestion area and may be incomplete.
8. Landmark distance along the route uses a local segment projection over the returned geometry. It is suitable for progress ordering but remains an approximation; left/right classification is intentionally reported as `near route`.
9. Camera placement uses MapLibre's center, bearing, pitch, zoom, and padding APIs; terrain-aware suspension, collision-aware camera motion, and a fixed screen-space anchor are limited by MapLibre's public camera API and are not implemented.
