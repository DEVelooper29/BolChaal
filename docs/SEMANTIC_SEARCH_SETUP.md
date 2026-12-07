# Hybrid semantic search (local)

Prerequisites: existing landmark table, 1,024-dimensional Qwen3 embeddings backfilled, and local Ollama running. This PR does not rerun or modify the existing backfill or relevance scores.

1. Run `supabase/migrations/202612060002_landmark_vector_search.sql` in Supabase SQL Editor. The RPC is executable only by the service role.
2. Confirm the stored model identity with:

```sql
SELECT embedding_model, embedding_model_digest, COUNT(*)
FROM public.landmarks WHERE embedding IS NOT NULL
GROUP BY 1, 2;
```

3. Check `ollama list` and `GET http://127.0.0.1:11434/api/tags`. The digest must match the stored vectors. Set in backend/.env:

```dotenv
SEMANTIC_SEARCH_ENABLED=true
EMBEDDING_BASE_URL=http://127.0.0.1:11434
EMBEDDING_MODEL=qwen3-embedding:0.6b
EMBEDDING_TIMEOUT_SECONDS=8
# Optional: EMBEDDING_MODEL_DIGEST=<actual full stored digest>
```

4. From backend, run `uv sync --extra test`, then `uv run pytest` and `uv run uvicorn app.main:app --reload`.
5. Test `GET /api/places/search?q=Siddapura%20bus%20stop` and `GET /api/destination?q=Siddapura%20bus%20stop`. Also try Siddapura bus stand, Kodathi Wipro bus stop, Kannada and Hindi names, and a nonexistent place.
6. Verify the agent confirms semantic-only suggestions. A semantic similarity score is not a calibrated confidence probability. Thresholds and weights are provisional; evaluate on real landmark queries.

The switch defaults to false. When enabled, a missing/unreachable embedding service or vector RPC falls back to category-aware lexical ranking. Generic category searches retain existing behavior. No embeddings are generated at frontend or agent level. Do not enable the flag in the hosted environment until its authenticated inference endpoint is available. Cloud Run and route prominence changes are separate PRs.
