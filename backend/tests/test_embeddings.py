import httpx
import pytest
from app.settings import Settings
from app.services import embeddings


@pytest.mark.asyncio
async def test_query_embedding_and_digest(monkeypatch):
    original_client = httpx.AsyncClient
    seen = []

    def respond(request):
        seen.append(request.url.path)
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "qwen3-embedding:0.6b", "digest": "abc"}]})
        assert b"bus stop" in request.content
        return httpx.Response(200, json={"embeddings": [[1.0] + [0.0] * 1023]})

    monkeypatch.setattr(embeddings.httpx, "AsyncClient",
                        lambda **kwargs: original_client(transport=httpx.MockTransport(respond), **kwargs))
    vector, digest = await embeddings.embed_query("siddapura busstop", Settings(embedding_model_digest="abc"))
    assert len(vector) == 1024 and digest == "abc"
    assert seen == ["/api/tags", "/api/embed"]
    with pytest.raises(ValueError, match="digest"):
        await embeddings.embed_query("siddapura", Settings(embedding_model_digest="different"))
