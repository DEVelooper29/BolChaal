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


@pytest.mark.asyncio
async def test_shared_client_retains_digest_validation_and_keep_alive():
    import json

    seen = []
    def respond(request):
        seen.append(request.url.path)
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "qwen3-embedding:0.6b", "digest": "abc"}]})
        assert json.loads(request.content)["keep_alive"] == "15m"
        return httpx.Response(200, json={"embeddings": [[1.0] + [0.0] * 1023]})

    settings = Settings(embedding_model_digest="abc", embedding_keep_alive="15m")
    async with httpx.AsyncClient(base_url="http://ollama.test", transport=httpx.MockTransport(respond)) as http:
        await embeddings.prewarm_embedding(http, settings)
        await embeddings.embed_query("test", settings, http=http)
        assert not http.is_closed
        with pytest.raises(ValueError, match="digest"):
            await embeddings.embed_query("test", Settings(embedding_model_digest="bad"), http=http)
    assert seen == ["/api/tags", "/api/embed", "/api/tags", "/api/embed", "/api/tags"]


@pytest.mark.asyncio
@pytest.mark.parametrize("shared_client", [False, True])
@pytest.mark.parametrize("api_key", [None, "", "test-proxy-key"])
async def test_embedding_proxy_auth(monkeypatch, shared_client, api_key):
    if api_key is None:
        monkeypatch.delenv("EMBEDDING_API_KEY", raising=False)
    else:
        monkeypatch.setenv("EMBEDDING_API_KEY", api_key)
    settings = Settings(_env_file=None, embedding_base_url="https://ollama.test",
                        embedding_model_digest="abc")
    seen = []

    def respond(request):
        seen.append((request.method, request.url.path))
        assert request.url.host == "ollama.test"
        assert request.headers.get("X-API-Key") == (api_key or None)
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.embedding_model, "digest": "abc"}]})
        return httpx.Response(200, json={"embeddings": [[1.0] + [0.0] * 1023]})

    transport = httpx.MockTransport(respond)
    if shared_client:
        async with httpx.AsyncClient(base_url=settings.embedding_base_url, transport=transport) as http:
            await embeddings.prewarm_embedding(http, settings)
            vector, digest = await embeddings.embed_query("test", settings, http=http)
            assert not http.is_closed
            assert "X-API-Key" not in http.headers
    else:
        original_client = httpx.AsyncClient
        monkeypatch.setattr(embeddings.httpx, "AsyncClient",
                            lambda **kwargs: original_client(transport=transport, **kwargs))
        vector, digest = await embeddings.embed_query("test", settings)
    assert len(vector) == 1024 and digest == "abc"
    assert seen == [("GET", "/api/tags"), ("POST", "/api/embed")] * (2 if shared_client else 1)
