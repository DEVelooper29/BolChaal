<div align="center">

# BolChaal · बोलचाल

### Navigation that speaks your language — and understands the landmarks around you.

A voice-first, landmark-aware navigation prototype built for India.<br>
Ask for directions naturally. Clarify places by familiar landmarks. Follow the route in your own language.

![Next.js](https://img.shields.io/badge/Next.js-15-111827?style=flat-square&logo=nextdotjs)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-Agent-334155?style=flat-square)
![Supabase](https://img.shields.io/badge/Supabase-PostGIS%20%2B%20pgvector-3ECF8E?style=flat-square&logo=supabase&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Quick%20start-2496ED?style=flat-square&logo=docker&logoColor=white)

[**Try it locally**](#quick-start) · [**How it works**](#how-it-works) · [**Performance**](#performance) · [**Developer guide**](docs/DEVELOPMENT.md)

</div>

---

## Why BolChaal?

Directions in India often sound less like street addresses and more like *"turn near the temple, then go past the petrol pump."* Place names can have different spellings, pronunciations, and local names, and a destination search may return multiple equally plausible places.

BolChaal explores a more conversational approach: use familiar landmarks as navigation checkpoints, understand the user's intent in their language, and ask for clarification when a destination is ambiguous.

**Built for Bharat** · A hackathon prototype focused on Siddapura and the surrounding Whitefield area in Bengaluru.

## What you can do

| Experience | What BolChaal does |
| :--- | :--- |
| **Speak naturally** | Voice or text input, automatic language detection, conversational intent understanding and contextual follow-up questions. |
| **Find local places** | Typo-tolerant name matching, curated aliases, category-aware search and optional semantic retrieval using Qwen embeddings. |
| **Navigate by landmarks** | Selects recognizable, route-relevant checkpoints using PostGIS geometry, landmark relevance, maneuver proximity and deduplication. |
| **See the route as it loads** | Streams route geometry before landmark enrichment finishes, draws the route progressively and reveals landmarks in travel order. |
| **Explore in 3D** | MapLibre maps, 3D buildings, a Three.js vehicle presentation and an interactive simulated navigation mode with speed controls. |
| **Travel your way** | Car, walking and cycling routes, live GPS or simulation, maneuver cues, off-route warnings and arrival announcements. |
| **Sign in or continue as a guest** | Optional Supabase authentication with Google sign-in when configured; guest navigation remains available. |

### Speak in the language you prefer

| English | हिंदी | ಕನ್ನಡ |
| :--- | :--- | :--- |
| Take me to Brookfield Mall. | मुझे ब्रुकफील्ड मॉल जाना है। | ನನ್ನನ್ನು ಬ್ರೂಕ್‌ಫೀಲ್ಡ್ ಮಾಲ್‌ಗೆ ಕರೆದುಕೊಂಡು ಹೋಗಿ. |
| Where is the next landmark? | अगला लैंडमार्क कहाँ है? | ಮುಂದಿನ ಗುರುತು ಎಲ್ಲಿದೆ? |

English, Hindi and Kannada are currently selectable. The language catalogue also includes the other 20 languages in the Eighth Schedule of the Indian Constitution, with capability gates for future rollout. Voice playback depends on available device/provider support.

## Quick start

> [!TIP]
> **Just want to explore the prototype?** The default Docker setup needs no API keys or environment files. Start Docker Desktop (or Docker Engine with Compose v2) first.

```bash
git clone https://github.com/DEVelooper29/BolChaal.git
cd BolChaal
docker compose up --build -d
```

Open **[localhost:3000](http://localhost:3000)**, continue as a guest and try a destination such as **"Take me to Brookfield Mall."** Simulation is enabled in the default Docker configuration.

The quick start runs the frontend locally and uses the hosted backend and agent on Render. Internet access and working hosted services are required; the first request may take longer after a cold start. Optional semantic search and sign-in depend on server/build configuration.

```bash
docker compose logs -f
docker compose down
```

See the [Docker quick-start guide](DOCKER-QUICKSTART.md) for details.

## How it works

BolChaal separates the map experience, conversational state and geospatial retrieval into three services.

```mermaid
flowchart TD
    U["User · voice / text / GPS"] --> F["Next.js frontend<br/>MapLibre + Three.js"]
    F -->|"Audio · /api/transcribe"| B["FastAPI backend"]
    B --> STT["Groq Whisper"]
    F -->|"Text / navigation events"| A["LangGraph agent"]
    A -->|"Intent + narration"| L["Groq / Ollama"]
    A <-->|"Search, route, progress"| B
    A <--> C[("SQLite checkpoints")]
    B <--> DB[("Supabase<br/>PostGIS + pgvector")]
    B <--> O["OSRM routing"]
    B <--> E["Ollama embeddings"]
    A -->|"SSE: route → landmarks → final"| F
    F --> V["Map + spoken guidance"]
```

### From a spoken request to a route

1. **Understand:** Transcribe voice input, interpret navigation intent and maintain trip context in the agent.
2. **Resolve:** Search the landmark catalogue by name, alias and optional vector similarity. If the destination is ambiguous, ask the user to choose rather than guessing.
3. **Route:** Request an OSRM route in the appropriate travel profile and stream the geometry to the map.
4. **Enrich:** Retrieve landmarks along the route with PostGIS, validate proximity and maneuver association, score and consolidate useful checkpoints.
5. **Guide:** Track live or simulated position and generate event-driven directions, next-landmark cues and arrival messages.

### Hybrid destination search

```mermaid
flowchart LR
    Q["Normalized query"] --> N["Lexical lookup"]
    Q --> A["Alias lookup"]
    Q --> E["Qwen3 embedding"]
    E --> V["pgvector RPC"]
    N --> M["Merge / deduplicate"]
    A --> M
    V --> M
    M --> R["Category-aware<br/>hybrid ranking"]
    R --> D{"Ambiguous?"}
    D -->|Yes| C["Ask for clarification"]
    D -->|No| T["Calculate route"]
```

The retrieval branches run concurrently when semantic search is enabled. The backend checks the embedding model digest against the stored vector identity, keeps the model warm and falls back to lexical matching if semantic retrieval is unavailable. Category-only searches retain their dedicated lookup path.

### Landmark intelligence

A point near a road is not necessarily a useful navigation checkpoint. BolChaal validates candidates against the route geometry and category-specific corridors, associates them with maneuvers where appropriate, and consolidates physical duplicates. Ranking balances stored relevance, route proximity and maneuver proximity, with diversity and spacing rules to avoid repetitive instructions.

```mermaid
flowchart TD
    R["OSRM route geometry + maneuvers"] --> P["PostGIS corridor retrieval<br/>Default: 100 m on either side"]
    P --> G["Project candidates onto actual route"]
    G --> F{"Category-specific<br/>geometry checks"}
    F -->|"Ineligible"| X["Reject candidate"]
    F -->|"Eligible"| S["Associate valid maneuvers"]
    S --> W["Weighted base score"]
    W --> B["Recognizability bonus<br/>+0.08 for qualifying named major sites"]
    B --> D["Physical deduplication<br/>Names, aliases, category, distances, junctions"]
    D --> C["Anchored 120 m route clusters"]
    C --> H["Rank cluster winners<br/>Category diversity penalty"]
    H --> M["Enforce 50 m minimum spacing"]
    M --> O["Selected checkpoints<br/>Sorted in route order"]
    O --> A["Agent removes destination itself<br/>Map markers + spoken cues"]

    classDef input fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
    classDef decision fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef rank fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    classDef result fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef rejected fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    class R,P,G input
    class F decision
    class W,B,D,C,H,M rank
    class O,A result
    class X rejected
```

**Weighted base score**

```mermaid
flowchart LR
    A["Stored relevance · 65%"] --> D["Base score"]
    B["Route proximity · 20%"] --> D
    C["Valid maneuver proximity · 15%"] --> D
    D --> E["Bounded recognizability bonus"]
    E --> F["Ranking score"]
```

| Eligibility examples | Default maximum distance from route |
| :--- | ---: |
| Bus stops and traffic signals | 25 m |
| Small shops | 35 m |
| Restaurants and cafes | 50 m |
| Schools and places of worship | 75 m |
| Fuel stations, hospitals and malls | 100 m |

These corridors are capped by the configured retrieval corridor. Strict categories must also pass travelled-segment and ambiguity checks; valid junction-associated signals have a limited exception. Deduplication retains the highest-ranked physical representative, then diversity-aware selection picks one winner per cluster. The final spacing pass removes winners closer than 50 m to a stronger retained checkpoint. Scores are ranking heuristics, not probabilities.

Read the [landmark relevance guide](docs/LANDMARK_RELEVANCE_SETUP.md) and [semantic search setup](docs/SEMANTIC_SEARCH_SETUP.md) for the implementation details.

## Performance

We instrumented the agent and backend, identified sequential database requests and cold embedding inference as bottlenecks, then introduced concurrent retrieval, parallel route/reference lookup, HTTP client reuse and embedding prewarming.

| Local prototype benchmark | Before | After | Latency reduction |
| :--- | ---: | ---: | ---: |
| First full route request | 16.34 s | 8.95 s | **45.2%** |
| First destination search | 11.56 s | 5.16 s | **55.4%** |
| Mean of two warm full route turns | 7.18 s | 5.95 s | **17.2%** |
| First user-request embedding inference | 4,503 ms | 44 ms | **99.0%** |

*Observed in a small local before/after trial, not a production SLA or controlled load test. The optimized first request followed a successful ~4.14 s startup prewarm. Queries were compared in apparent order; incomplete trace details and workload differences limit strict equivalence. These are agent/backend timings, not full browser rendering or playback times. Search quality and latency should be retested on matched workloads.*

[Benchmark methodology](docs/PERFORMANCE_BASELINE.md) · [Optimization details](docs/PERFORMANCE_OPTIMIZATIONS.md)

## Tech stack

| Layer | Technologies |
| :--- | :--- |
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Mapping & visualization | MapLibre GL JS, OpenFreeMap, Three.js |
| Conversation & orchestration | LangGraph, FastAPI, SQLite checkpoints |
| Speech & language | Groq Whisper, Groq LLMs, Ollama/Qwen fallback, browser speech synthesis |
| Search & geography | Supabase PostgreSQL, PostGIS, pgvector, Qwen3-Embedding (1,024 dimensions) |
| Routing & map data | OSRM, OpenStreetMap |
| Deployment & testing | Docker Compose, Render, pytest, Vitest |

## Develop locally

For a fully local backend, agent and frontend, install **Python 3.11+**, **uv**, **Node.js 22+**, npm and Docker if using Compose. Configure your own Groq and Supabase credentials; install Ollama for optional local inference.

### 1. Configure data and environment

- Copy `backend/.env.example` to `backend/.env`, `agent/.env.example` to `agent/.env`, and `frontend/.env.example` to `frontend/.env.local`. Fill in the relevant credentials and URLs.
- Apply the versioned [Supabase migrations](supabase/migrations/) to a compatible database in chronological order after reviewing the setup guides. Import your landmark catalogue; schema migrations alone do not populate it. Do not run the deprecated destructive places migration.
- To enable semantic search, backfill model-compatible vectors, run `ollama pull qwen3-embedding:0.6b`, and configure `SEMANTIC_SEARCH_ENABLED=true` on the backend. See the [semantic search guide](docs/SEMANTIC_SEARCH_SETUP.md).
- Never commit secret or service-role keys. Frontend auth uses only public configuration. See [authentication setup](docs/auth-integration.md).

### 2. Start the three services

Run each block from the repository root in its own terminal.

```bash
# Terminal 1 · Backend
cd backend
uv sync --extra test
uv run uvicorn app.main:app --reload --port 8000
```

```bash
# Terminal 2 · Agent
cd agent
uv sync
uv run uvicorn bolchaal_agent.main:app --reload --port 8001
```

```bash
# Terminal 3 · Frontend
cd frontend
npm ci
npm run dev
```

Frontend: [localhost:3000](http://localhost:3000) · Backend API docs: [localhost:8000/docs](http://localhost:8000/docs) · Agent: [localhost:8001](http://localhost:8001)

Alternatively, after configuring the backend and agent environment files:

```bash
docker compose -f docker-compose.local.yml up --build -d
```

If using Ollama from Docker, configure its reachable host URL, including `EMBEDDING_BASE_URL` when semantic search is enabled. For all setup options, endpoint details and mobile testing, see the [developer guide](docs/DEVELOPMENT.md).

## Repository layout

```text
BolChaal/
├── frontend/              # UI, map, voice input, simulation and navigation
├── agent/                 # LangGraph state machine, tools and conversation
├── backend/               # APIs, hybrid search, route and landmark services
├── supabase/migrations/   # Versioned database schema and RPCs
├── docs/                  # Setup, design and benchmark guides
├── docker-compose.yml     # Quick start against hosted services
└── docker-compose.local.yml
```

## Documentation & validation

| Guide | Explore |
| :--- | :--- |
| [Developer guide](docs/DEVELOPMENT.md) | Configuration, API endpoints, tests, debugging, device testing |
| [Multimodal routing](docs/MULTIMODAL_ROUTING.md) | Car, pedestrian and cycling profiles |
| [Landmark relevance](docs/LANDMARK_RELEVANCE_SETUP.md) | Candidate filtering and ranking |
| [Hybrid search](docs/SEMANTIC_SEARCH_SETUP.md) | Vector search and embedding configuration |
| [Authentication](docs/auth-integration.md) | Google sign-in and optional phone authentication |
| [Bhashini TTS](docs/BHASHINI_TTS_SETUP.md) | Optional speech integration setup |
| [Performance baseline](docs/PERFORMANCE_BASELINE.md) | Reproduce latency measurements |

Run `uv run pytest` in the backend and agent directories after installing test dependencies, and `npm test && npm run typecheck && npm run build` in the frontend.

## What's next?

- [ ] Consolidate destination retrieval into fewer database RPC calls and investigate vector query plans.
- [ ] Improve nearby landmark lookup and measure search quality on a larger multilingual query set.
- [ ] Validate additional Indian languages and expand verified landmark coverage.
- [ ] Improve navigation recovery, accessibility and real-world GPS reliability.

## Prototype scope & acknowledgements

BolChaal is an experimental navigation prototype, not a safety-certified navigation product. Landmark coverage is limited by imported data; live GPS, off-route detection and voice availability vary. Automatic rerouting and background navigation are not implemented. Authentication does not make all navigation endpoints private. Public routing endpoints are intended for light testing.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Mapping and routing powered by OpenFreeMap, MapLibre and OSRM. Vehicle asset attribution is documented in [its license](frontend/public/models/vehicle/LICENSE.md).

<div align="center">

**Built for Bharat. Designed around the way people actually ask for directions.**

</div>
