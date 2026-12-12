# Test agent memory locally

Run the frontend, FastAPI backend, agent, and memory worker on your machine. The agent and worker share one absolute path to a writable SQLite file. Run one instance of each. Keep the worker's server-side key in its environment or a private .env file.

## Supabase and model setup

1. Use a Supabase development project. It can be hosted or run locally with the Supabase CLI and Docker. Apply the repository's landmark and agent memory migrations to that development database. Load the local landmark seed or a development catalog. The memory migration can also run independently for memory tests.
2. Configure the frontend and backend with the development Supabase URL and publishable key using the existing auth setup. Create two recoverable test users using Supabase Auth. For a test without OAuth, obtain each user's token through the project's password login endpoint and submit turns over HTTP.
3. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in the agent environment. Give the worker the backend's `SUPABASE_SECRET_KEY` or legacy `SUPABASE_SERVICE_ROLE_KEY` for the same project. This key is server-side only and can bypass row-level security. The agent uses the signed-in user's token for memory reads.
4. Configure the agent and worker's LLM settings. Run Ollama and pull the 396 MB quantized model with `ollama pull xagi/qwen3-embedding:0.6b-q4_k_m` or configure the same compatible 1024-dimensional model and digest for both. The worker embeds summaries once. Recall embeds queries only when saved memory is requested.

## Start and verify

From the repository root, set the same absolute `CHECKPOINT_PATH` in the agent and worker terminals. Run:

```powershell
uv run --project backend uvicorn app.main:app --port 8000
uv run --project agent uvicorn bolchaal_agent.main:app --port 8001
uv run --project agent python "agent memory/worker.py"
```

Start Next.js from the frontend directory with `npm ci` and `npm run dev`. Use separate terminals for the commands. For agent and backend settings loaded from their own `.env` files, start each process from its project directory or export the variables into its terminal.

Sign in, ask for a place, select it, and start a trip in simulation. End the trip and check that the worker creates a memory with an embedding and a trip outcome in your development Supabase project. Open a fresh browser session, sign in as the same user, supply a location, and ask for the destination indirectly. Verify that the route starts at the new location. Repeat the recall as the second user and check for no match.

The worker polls SQLite every minute. A terminal trip event or the oldest pending event reaching two hours makes a batch eligible. A batch stays readable in SQLite until the worker confirms the Supabase write. Tests use a controlled clock to exercise the deadline and restart paths.

SQLite is local to the host. A different agent pod with a separate file cannot resume its active trips or read its pending exchanges. Supabase holds only processed memory. Production migrations and deployments are outside this local verification.

## Automated local smoke test

Use a disposable local Supabase project with all repository migrations applied.
Export the same local settings used above, plus `SUPABASE_SERVICE_ROLE_KEY` for
the test only. The test uses this key to create and remove two temporary test
users and one landmark. The worker reuses the server-side key.
Configure the local Ollama chat and embedding models and leave `GROQ_API_KEY`
empty so the smoke test uses local inference.

```powershell
$env:BOLCHAAL_LIVE_MEMORY_TEST = '1'
uv run --project agent pytest -q -s agent/tests/test_live_memory.py
```

This exercises real Supabase Auth, the streamed agent turn, the backend landmark
catalog, SQLite, local summary and embedding inference, and cross-session recall.
The test substitutes a predictable OSRM response so it can verify arrival and
the next route's origin without an external routing server.
