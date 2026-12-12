"""Tests for the remote embedding endpoint used by agent memory."""
import json
from types import SimpleNamespace

import httpx
import pytest
from pydantic import SecretStr

from bolchaal_agent.memory import DIMENSIONS, embed


@pytest.mark.asyncio
async def test_embed_calls_remote_embed_endpoint_without_tags_lookup():
    requests = []

    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.method == "POST"
        assert request.url.path == "/api/embed"
        assert request.headers["X-API-Key"] == "test-key"
        body = json.loads(request.content)
        assert body == {
            "model": "xagi/qwen3-embedding:0.6b-q4_k_m",
            "input": ["remember this"],
            "truncate": False,
        }
        return httpx.Response(200, json={"embeddings": [[0.25] * DIMENSIONS]})

    settings = SimpleNamespace(
        embedding_base_url="https://embedding.example",
        embedding_api_key=SecretStr("test-key"),
        embedding_model="xagi/qwen3-embedding:0.6b-q4_k_m",
        embedding_model_digest="remote-qwen3-embedding-0.6b-v1",
        embedding_timeout_seconds=60,
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        vector, digest = await embed(client, settings, "remember this")

    assert len(requests) == 1
    assert len(vector) == DIMENSIONS
    assert digest == "remote-qwen3-embedding-0.6b-v1"
