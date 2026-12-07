# First latency optimization pass

Built on the latency baseline (PR #8). No changes to match thresholds, candidate limits, category handling, result merge order, ranking, checkpoint rules or frontend animations.

- Lexical, alias and semantic retrieval now overlap. A fresh builder per query uses the existing synchronous Supabase client's HTTP pool. Category-only searches still do not run semantic retrieval. Semantic failure still falls back to lexical results; mandatory lexical/alias failures remain errors.
- Backend lifespan owns a reusable Ollama HTTP client. Every query still validates the model digest, uses the existing inference timeout and validates native dimensions. With semantic search enabled, a best-effort startup prewarm runs asynchronously; it sends only a fixed generic query. It never calls Supabase. Disable with EMBEDDING_PREWARM=false. EMBEDDING_KEEP_ALIVE defaults to 15m; adjust to fit available model-server memory. A failed prewarm never blocks backend startup. An immediate first request can still overlap cold model loading.
- Route calculation and nearby-reference lookup overlap when references are absent; existing references skip the lookup. Existing error precedence and landmark enrichment remain unchanged. A routing call may now occur even when the parallel reference lookup reports a credential error.
- Preserve [perf] timings; destination.parallel_retrieval measures elapsed time across the overlapping branches. Do not sum concurrent spans.

## Compare

Use docs/PERFORMANCE_BASELINE.md with identical queries, environment, source location and language. Restart backend and agent; no frontend changes or migrations. Keep semantic search enabled. Record cold startup prewarm separately; compare the first request after prewarm, plus warm runs. Report search quality and timing; no guaranteed latency reduction without measurement. Do not log raw inputs. Test the backend and agent with uv run pytest from their respective folders.
