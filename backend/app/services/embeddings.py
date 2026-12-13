"""Ollama query inference and model-matched pgvector retrieval."""
import asyncio
import json
import math
from typing import Any

import httpx

from ..settings import Settings
from ..logging import perf_span

DIMENSIONS = 1024
QUERY_INSTRUCTION = "Retrieve the geographic landmark matching the navigation query."


def query_text(query: str) -> str:
    # The existing lexical normalizer compacts bus stop to busstop.
    words = " ".join("bus stop" if word == "busstop" else word for word in query.split())
    return f"Instruct: {QUERY_INSTRUCTION}\nQuery: {words}"


async def embed_query(
    query: str, settings: Settings, *, http: httpx.AsyncClient | None = None,
) -> tuple[list[float], str]:
    if http is None:
        # Standalone callers/tests retain the self-contained client path.
        async with httpx.AsyncClient(
            base_url=settings.embedding_base_url.rstrip("/"),
            timeout=settings.embedding_timeout_seconds,
        ) as owned_http:
            return await embed_query(query, settings, http=owned_http)
    # Keep credentials scoped to Ollama requests, including prewarm and shared clients.
    api_key = settings.embedding_api_key.get_secret_value() if settings.embedding_api_key else ""
    headers = {"X-API-Key": api_key} if api_key else None
    with perf_span("embedding.model_metadata"):
        tags = await http.get("/api/tags", headers=headers)
        tags.raise_for_status()
        digest = next((entry.get("digest") for entry in tags.json()["models"]
                       if settings.embedding_model in (entry.get("name"), entry.get("model"))), None)
        if not digest or (settings.embedding_model_digest and digest != settings.embedding_model_digest):
            raise ValueError("Embedding model digest missing or mismatched")
    # Native dimensions match the backfill. No dimensions parameter needed.
    with perf_span("embedding.inference", model=settings.embedding_model):
        response = await http.post("/api/embed", json={
            "model": settings.embedding_model,
            "input": [query_text(query)],
            "truncate": False,
            "keep_alive": settings.embedding_keep_alive,
        }, headers=headers)
        response.raise_for_status()
    vectors = response.json()["embeddings"]
    if len(vectors) != 1 or len(vectors[0]) != DIMENSIONS:
        raise ValueError("Unexpected embedding dimensions")
    vector = [float(value) for value in vectors[0]]
    if not all(math.isfinite(value) for value in vector) or not any(vector):
        raise ValueError("Invalid query embedding")
    return vector, digest


async def semantic_candidates(
    client: Any, query: str, settings: Settings, excluded_ids: set[str],
    *, http: httpx.AsyncClient | None = None,
) -> list[dict[str, Any]]:
    # Bound total inference latency, including model metadata lookup.
    with perf_span("embedding.total"):
        vector, digest = await asyncio.wait_for(
            embed_query(query, settings, http=http), timeout=settings.embedding_timeout_seconds,
        )
    params = {
        "query_embedding": json.dumps(vector, separators=(",", ":"), allow_nan=False),
        "query_model": settings.embedding_model,
        "query_model_digest": digest,
        "result_limit": settings.embedding_candidate_limit,
        "excluded_ids": sorted(excluded_ids),
    }
    with perf_span("embedding.vector_rpc"):
        response = await asyncio.to_thread(
            lambda: client.rpc("search_landmark_embeddings", params).execute()
        )
        if getattr(response, "error", None):
            raise RuntimeError("Vector search RPC failed")
    return list(response.data or [])


async def prewarm_embedding(http: httpx.AsyncClient, settings: Settings) -> None:
    """Best-effort model load without a destination or database lookup."""
    from ..logging import api_error

    try:
        with perf_span("embedding.prewarm", model=settings.embedding_model):
            await asyncio.wait_for(
                embed_query("navigation landmark", settings, http=http),
                timeout=settings.embedding_timeout_seconds,
            )
    except Exception as exc:
        api_error("embedding", "prewarm_failed", error_type=type(exc).__name__)
