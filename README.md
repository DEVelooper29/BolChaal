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

[**Try it locally**](#quick-start) · [**How it works**](#how-it-works) · [**Mathematics**](#the-mathematics-behind-bolchaal) · [**Performance**](#performance) · [**Developer guide**](docs/DEVELOPMENT.md)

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
    A["Route geometry"] --> B["PostGIS candidate retrieval"]
    B --> C["Category-aware eligibility"]
    C --> D["Weighted scoring"]
    R["Relevance · 65%"] --> D
    P["Route proximity · 20%"] --> D
    M["Maneuver proximity · 15%"] --> D
    BNS["Recognizability + personal preference"] --> D
    D --> E["Physical deduplication"]
    E --> F["Clustering & diversity ranking"]
    F --> G["Minimum spacing"]
    G --> H["Final navigation checkpoints"]
```

**Scoring:** 65% stored relevance, 20% route proximity and 15% valid maneuver proximity, with a bounded +0.08 recognizability bonus for qualifying named major sites and a user-specific adjustment from −0.15 to +0.20. Winners are selected from anchored 120 m clusters with a category diversity penalty. See [the mathematical rationale](#the-mathematics-behind-bolchaal) below.

| Eligibility examples | Default maximum distance from route |
| :--- | ---: |
| Bus stops and traffic signals | 25 m |
| Small shops | 35 m |
| Restaurants and cafes | 50 m |
| Schools and places of worship | 75 m |
| Fuel stations, hospitals and malls | 100 m |

These corridors are capped by the configured retrieval corridor. Strict categories must also pass travelled-segment and ambiguity checks; valid junction-associated signals have a limited exception. Deduplication retains the highest-ranked physical representative, then diversity-aware selection picks one winner per cluster. The final spacing pass removes winners closer than 50 m to a stronger retained checkpoint. Scores are ranking heuristics, not probabilities.

Read the [landmark relevance guide](docs/LANDMARK_RELEVANCE_SETUP.md) and [semantic search setup](docs/SEMANTIC_SEARCH_SETUP.md) for the implementation details.

## The mathematics behind BolChaal

BolChaal distinguishes **destination identity** (which place the user means), **geographic eligibility** (whether a landmark is relevant to the travelled route), and **navigation usefulness** (which eligible landmark makes the best spoken reference). These are different signals; neither a text similarity score nor a landmark ranking score is a calibrated probability.

> [!NOTE]
> The numerical weights below describe the current implementation and its engineering rationale. They are hand-designed starting values, not coefficients fitted to a large navigation dataset or proven optimal by a controlled experiment. Distances are in metres unless otherwise stated, and operational defaults can be overridden where configuration permits.

### 1. Destination matching: lexical and semantic evidence

For non-exact lexical matches, each normalized query token is compared with its best matching candidate token using Python's SequenceMatcher ratio. Let $T$ be the mean of these best token similarities, $Q$ the whole-phrase similarity and $C$ the fraction of query tokens whose best similarity is at least 0.72.

```math
L=0.75T+0.15Q+0.10C
```

| Value | Design rationale |
| :--- | :--- |
| 0.75 token similarity | Prioritize the identity-bearing words despite word reordering, spelling differences and speech transcription errors. |
| 0.15 phrase similarity | Preserve some sensitivity to the full name and word order without making it brittle. |
| 0.10 token coverage | Reward matching the complete query rather than just a plausible fragment. |
| 0.72 token threshold; 0.80 minimum coverage | Require most of the query to have reasonable token matches; weaker coverage returns zero. |
| 0.86 compact-name threshold | Allow a strong match after removing spaces, useful when speech recognition splits a proper noun. Exact normalized matches score 1. |

Optional Qwen embeddings provide cosine similarity:

```math
E=\frac{\mathbf q\cdot\mathbf v}{\lVert\mathbf q\rVert_2\lVert\mathbf v\rVert_2}
```

The hybrid ranker combines available signals using a normalized weighted average:

```math
S_{\mathrm{hybrid}}=\frac{\sum_{i\in A}w_i x_i}{\sum_{i\in A}w_i}
```

| Signal | Nominal weight | Design rationale |
| :--- | ---: | :--- |
| Semantic similarity, clipped to [0, 1] | 0.45 | Recover related names, transliterations and descriptions that lexical matching misses. |
| Lexical identity | 0.30 | Anchor meaning to the actual name or alias. |
| Compatible requested category | 0.20 | Reward category agreement; explicitly incompatible categories are excluded rather than merely penalized. |
| Origin proximity | 0.05 | Prefer a nearby result modestly without assuming the nearest place is always the intended destination. |

Only available components enter the denominator: missing embeddings, category intent or origin do not contribute artificial zeros. Origin proximity uses $1/(1+d/1000)$, so a candidate 1 km away receives 0.5 for this component. The kilometre scale is a local-search heuristic, not a maximum search radius.

Exact compatible names/aliases take precedence (1.00 for a full exact match, 0.98 for an exact category-aware match). Strong lexical matches ($L\geq0.90$) retain a floor of $0.97L$ so a poor vector score cannot erase reliable name evidence. Lexical candidates normally need 0.62 to qualify; semantic retrieval defaults to 0.68 cosine similarity. Lexical auto-selection uses 0.84 and a 0.12 lead over competing candidates; hybrid non-exact auto-selection additionally requires strong lexical evidence. Close alternatives (gap below 0.12, up to three) are presented for clarification, and semantic-only singleton suggestions require confirmation. These thresholds trade recall against the higher cost of navigating to the wrong place.

Sources: [lexical matching](backend/app/services/destinations.py), [hybrid ranker](backend/app/services/hybrid_search.py), [embedding configuration](docs/SEMANTIC_SEARCH_SETUP.md).

### 2. Geographic eligibility and distance

For two coordinates, the Haversine formula approximates great-circle distance:

```math
a=\sin^2\left(\frac{\Delta\phi}{2}\right)+\cos\phi_1\cos\phi_2\sin^2\left(\frac{\Delta\lambda}{2}\right)
```

```math
d=2r\arcsin(\sqrt a)
```

Here angles are in radians and $r$ is approximately 6,371 km, the mean Earth radius. For short route segments, BolChaal uses a local planar approximation: 111,320 m per degree of latitude, scaled by the cosine of local latitude for longitude. These are geographic approximations, not learned ranking weights.

For a landmark vector $\mathbf p$ relative to a segment start and segment vector $\mathbf v$:

```math
t_{\mathrm{raw}}=\frac{\mathbf p\cdot\mathbf v}{\mathbf v\cdot\mathbf v}
```

```math
t=\operatorname{clip}(t_{\mathrm{raw}},0,1)
```

```math
d_{\perp}=\lVert\mathbf p-t\mathbf v\rVert_2
```

```math
s=s_{\mathrm{start}}+t\ell
```

The clamped fraction gives the nearest point on the finite segment; the raw fraction indicates whether the perpendicular foot falls outside the segment. Here $\ell$ is segment length and $s$ is distance along the route. Zero-length segments have no valid perpendicular fraction. This distinction helps reject misleading projections and order checkpoints by travel progress, rather than straight-line distance from the user.

| Geometry constant | Rationale |
| :--- | :--- |
| 100 m broad retrieval corridor | Retrieve a reasonable pool of nearby candidates, then filter more tightly by category. |
| 25 / 35 / 50 / 75 / 100 m category corridors | Small roadside objects need tighter localization than larger sites whose mapped point may be set back from the road. See the eligibility table above; all limits are capped by the retrieval corridor. |
| 20 m maneuver tolerance | Associate a cue with a nearby maneuver rather than reward every landmark near an unrelated turn. |
| 5 m projection slack | Allow a nearby alternative segment at a bend without attaching the landmark to a substantially worse projection. |
| 10 m ambiguity floor; twice the maneuver tolerance (40 m by default) | Detect nearly equivalent projections on distinct route passages while avoiding confusion with neighboring segments at a bend. |

Strict bus-stop and signal checks, with a narrow maneuver-associated signal exception, run before ranking. Proximity alone does not establish visibility, carriageway membership or correct travel direction; parallel roads and U-turns need dedicated validation. A high personal score cannot make a rejected candidate eligible.

Source: [route geometry](backend/app/services/routing.py), [eligibility implementation](backend/app/services/landmarks.py).

### 3. Global landmark relevance: category priors and community learning

An initial category-based prominence score is assigned when no existing score is available:

```math
R_0=0.80c
```

| Category examples | Raw prior $c$ | Initial relevance $R_0$ |
| :--- | ---: | ---: |
| Hospital, fuel, railway/bus station | 1.00 | 0.80 |
| Bus stop, traffic signal, temple, mall, church, mosque | 0.95 | 0.76 |
| School, university, police, park, fire station | 0.85 | 0.68 |
| Apartments, hotel, supermarket, sports centre | 0.75 | 0.60 |
| Playground, museum, marketplace | 0.70 | 0.56 |
| Bank, pharmacy, clinic, post office | 0.65 | 0.52 |
| Restaurant, cafe, bakery, fast food | 0.50 | 0.40 |
| Vehicle repair and tyre shops | 0.25 | 0.20 |
| Missing/generic category, tree, kiosk | 0.20 | 0.16 |
| Other unmatched category | 0.35 | 0.28 |

The ordering favors durable, distinctive and commonly referenced public infrastructure over smaller or less predictable businesses. The 0.80 multiplier leaves headroom between 0.80 and 1.00 for evidence-based or manual improvements. Existing valid relevance scores are preserved; the ranking code uses a neutral 0.50 fallback for missing or invalid values, not for a valid zero.

Community feedback updates the preserved baseline using a prior-weighted mean:

```math
R=\frac{20R_0+H_g+0.10F_g}{20+H_g+U_g+0.10F_g}
```

$H_g$ and $U_g$ are global helpful and unhelpful feedback counts; $F_g$ counts users who selected the landmark during onboarding. The score is bounded to [0, 1].

- **20 prior units:** The baseline has the influence of 20 observations, limiting volatility when feedback is sparse. One helpful or unhelpful observation moves the score toward 1 or 0 by at most $1/21$.
- **1.00 per explicit feedback event:** Direct navigation feedback is stronger evidence of usefulness than simply knowing a place.
- **0.10 per familiarity observation:** Ten onboarding selections carry the weight of one positive feedback event. Familiarity informs community relevance without immediately redefining it.

For example, with $R_0=0.76$, a single familiarity observation raises relevance to approximately 0.7612, while one positive feedback event raises it to 0.7714. One negative feedback event lowers it to 0.7238. This is a pseudo-count smoothing heuristic, not a calibrated posterior probability. Idempotent feedback records and familiarity counts reduce replay inflation.

Sources: [category baseline migration](supabase/migrations/202612060003_relevance_aware_route_landmarks.sql), [personalization implementation](https://github.com/DEVelooper29/BolChaal/pull/19), [global familiarity formula in migration history](https://github.com/DEVelooper29/BolChaal/pull/26). The global formula describes the SQL introduced in that PR; verify the separately applied Supabase schema/functions before treating it as the live deployment's formula.

### 4. Objective route-landmark ranking

For a distance $d$ and configured radius $r$ (in metres), linear proximity is:

```math
p(d,r)=\max\left(0,1-\frac{\max(0,d)}{\max(1,r)}\right)
```

This is interpretable: for normal configured radii, a landmark on the reference point scores 1, halfway to the limit scores 0.5, and at or beyond it scores 0. The 1 m denominator floor prevents division by zero and excessively small scales.

Let $D=p(d_{\perp},r_{\mathrm{category}})$ and let $M=p(d_{\mathrm{turn}},r_{\mathrm{turn}})$ for a valid associated maneuver (otherwise zero).

```math
S_{\mathrm{base}}=0.65R+0.20D+0.15M
```

| Weight | Why this balance? |
| :--- | :--- |
| 0.65 global relevance | Recognizability is the central goal of landmark-based spoken navigation. A slightly farther distinctive hospital can be more useful than an anonymous point immediately beside the road. |
| 0.20 route proximity | Favor nearby objects once eligibility is established; keep distance meaningful without letting it dominate landmark identity. |
| 0.15 maneuver proximity | Reward cues useful near turns, without making all selected landmarks turn cues. Essential maneuver instructions remain independent. |

The three weights total 1, providing a transparent base score in [0, 1]. A meaningful name in a qualifying major-site category (fuel, hospital, mall, worship, school/college/university, railway station) earns $B=0.08$ when $R\geq0.68$; otherwise $B=0$. The relevance threshold corresponds to the upper category-prior tiers, while the small bonus rewards durable named sites without an explicit brand preference. It does not bypass geographic filtering.

### 5. Personalization: familiar places and journey feedback

For each user–landmark pair, $F\in\{0,1\}$ indicates onboarding familiarity and $H,U$ are personal helpful/unhelpful counts:

```math
P=\operatorname{clip}\bigl(0.15F+0.08(H-U),-0.15,0.20\bigr)
```

```math
S_{\mathrm{rank}}=\operatorname{clip}(S_{\mathrm{base}}+B+P,0,1)
```

| Parameter | Design rationale and trade-off |
| :--- | :--- |
| +0.15 familiar landmark | Make onboarding immediately visible in personalized ranking, even before journey feedback exists. This is a strong boost, equal to the maximum maneuver contribution. |
| +0.08 / −0.08 per helpful / unhelpful event | Allow direct experience to reinforce or counteract familiarity with symmetric increments. |
| −0.15 lower bound | Limit demotion so negative feedback does not indefinitely suppress an otherwise useful landmark. |
| +0.20 upper bound | Limit promotion and prevent repeated feedback from increasing the score without bound. This still equals the entire route-proximity contribution. |
| [0, 1] final clipping | Keep the ranking scale bounded, even when bonuses combine; high scores may tie at the ceiling. |

A guest or a user without preferences has $P=0$. Preferences are separate from global relevance, although the same feedback can influence both mechanisms. The personal term can flip a cluster winner when the objective scores differ by less than its relative adjustment; therefore, personalization is influential, not just a tie-break.

**Known trade-off:** one onboarding selection plus one positive event reaches the positive cap. Three positive events without onboarding also reach it. A familiar café with an objective score of 0.60 can outrank a signal scoring 0.72 ($0.60+0.15=0.75$), assuming equal diversity factors. Familiarity is not proof of roadside visibility or maneuver usefulness. Trip-level feedback applied to several reached landmarks also has imperfect attribution. The current values should be evaluated against smaller, confidence-dependent bonuses and protected maneuver cues before production use.

Sources: [ranking implementation](backend/app/services/landmarks.py), [preferences API](backend/app/routers/navigation.py), [personalization guide](docs/PERSONALIZED_LANDMARKS.md).

### 6. Deduplication, diversity and checkpoint spacing

Repeated provisional winners of the same category are discounted:

```math
S_{\mathrm{adjusted}}=S_{\mathrm{rank}}(1-0.15)^n
=S_{\mathrm{rank}}(0.85)^n
```

$n$ is the number of consecutive preceding provisional cluster winners in that category. The first repetition retains 85% of the score, the second 72.25%, and the third 61.41%. A 15% multiplicative penalty encourages variety without an absolute category ban; valid maneuver-associated cues and missing categories are exempt. The factor is applied after clipping and evaluated during cluster selection.

| Spatial parameter | Design rationale |
| :--- | :--- |
| 30 m default deduplication; 60 m fuel; 100 m apartments; 150 m bus stops; 200 m railway stations | Distinct physical sites should remain separate, but larger premises and mapped features with multiple nodes may need wider identity-matching bounds. Both along-route and geographic distances are checked, along with identity/category conditions. |
| 80 m signal deduplication; 35 m unnamed-signal limit | Allow same-maneuver or named signals to consolidate while requiring closer evidence for generic unnamed nodes. |
| 60 m unique junction association; 120 m same-junction pair limit | Opposite junction arms may describe one intersection; require a common unambiguous anchor and bounded separation rather than merging every nearby signal. |
| 120 m anchored route clusters | Select a representative in a local stretch without chaining neighboring clusters into one enormous group. |
| 50 m final minimum along-route spacing | Remove overlapping checkpoint winners across cluster boundaries; keep stronger adjusted scores first, then restore travel order. |

These are distance heuristics suited to dense urban routes, not verified stop-area boundaries or fixed timing intervals. The spacing rule uses distance along the route, not a circular radius.

### 7. Nearby destination references

Landmarks used to describe a destination's surroundings have a different purpose from route checkpoints:

```math
S_{\mathrm{nearby}}=0.60R+0.40p(d,250)
```

The 60% relevance term favors recognizable references; the higher 40% proximity term emphasizes the destination's immediate surroundings, where there is no maneuver component. The default 250 m radius gives a compact local context, and the top-three unique-name limit keeps the spoken response manageable. The radius is configurable.

### 8. How we should validate the constants

The next step is a matched-route ablation study: replay the same routes with global-only ranking, current personalization and lower personal bonuses; hold candidate data, geometry and feedback history constant. Measure human-rated landmark recognition and usefulness, correct passage/announcement timing, maneuver coverage, redundant cues, false landmark references and destination-selection accuracy. Evaluate different travel modes, dense streets, parallel roads, U-turns and multilingual queries, and use held-out routes/users when tuning the weights.

Until that evaluation is complete, these values are transparent engineering hypotheses. The goal is not to maximize a score for its own sake, but to help users confidently identify the right landmark at the right point in their journey.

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
