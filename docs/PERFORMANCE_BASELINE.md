# Performance baseline before semantic-search optimization

The instrumentation-only change leaves search, routing, ranking, caches, and animation timing unchanged. Filter agent and backend logs by `[perf]`; the existing `[agent] tool_completed` and backend API request logs also contain duration and trace IDs. Use INFO logging. Disable verbose landmark candidate dumps for the benchmark.

## One local trial

From the repository root, in separate PowerShell terminals (with the existing environment files):

```powershell
cd backend
$env:LANDMARK_DEBUG_LOGS = "false"
$env:LOG_LEVEL = "INFO"
uv run uvicorn app.main:app --port 8000 2>&1 | Tee-Object -FilePath ../baseline-backend.txt
```

```powershell
cd agent
$env:LOG_LEVEL = "INFO"
uv run uvicorn bolchaal_agent.main:app --port 8001 2>&1 | Tee-Object -FilePath ../baseline-agent.txt
```

```powershell
cd frontend
npm run dev
```

Check frontend BACKEND_URL/AGENT_URL point to local services. Keep the same origin, language, travel mode, embedding model/settings (including SEMANTIC_SEARCH_ENABLED=true for hybrid tests), and destination text before and after optimization. Record the first run and subsequent warm runs separately; do not reuse a cached turn ID. For a first trial submit one normal text request (e.g. "take me to Brookfield Mall"). If a choice is required, retain both turn traces and note the choice. No new dependencies or migrations.

Extract logs from the repo root:

```powershell
Select-String -Path baseline-backend.txt,baseline-agent.txt -SimpleMatch '[perf]' | ForEach-Object { $_.Line } | Set-Content baseline-perf.txt
```

Browser DevTools Console: filter `[perf]`, preserve log, copy records. Browser stages are keyed by trace/routeId; animation stages use routeId. Use elapsed_ms for time since browser turn/agent turn start; duration_ms is stage-local. Browser at_ms is relative to the page's performance time origin, not server wall clock. Route first frame measures animation frame submission, not guaranteed GPU paint. Landmark animationstart/end events may be absent when reduced motion is enabled or an animation is interrupted. Voice total is transcription plus turn, not completion of playback or map animation.

## Interpret

- Agent: intent inference, node timings, emitted route/landmark milestones, total turn. Existing tool timings cover HTTP requests.
- Backend: lexical/category lookup, alias lookup (skipped indicator), model metadata, embedding inference, embedding total, vector RPC, semantic retrieval, candidate merge and ranking; OSRM including public-service throttle; geometry decoding; PostGIS retrieval, initial projection and row mapping, repeated segment projection, eligibility/maneuver work, scores, semantic dedup, clustering, diagnostic records, cluster ranking, spacing, ranking total, debug output.
- Browser: received streaming events and complete response, scheduled/actual route drawing and landmark CSS animation timings.

Some measurements are nested (embedding.total includes metadata and inference; semantic_retrieval includes embedding and vector RPC; ranking_total includes its sub-stages; agent nodes include tools). Do not sum overlapping spans. Failed spans report status=error. Stages that are not executed do not produce timings. A skipped alias span is explicitly labelled. Record candidate/geometry sizes as available. Do not compare cold and warm requests as if equivalent. One run is a smoke test, not a p95 estimate; repeat across multiple identical workloads before drawing performance conclusions.
