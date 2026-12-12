"""Opt-in live smoke test. Supabase and model requests use real local services."""
import json
import os
from urllib.parse import urlsplit
from uuid import uuid4

import aiosqlite
import httpx
import pytest

from app.main import create_app as create_backend
from app.settings import get_settings
from bolchaal_agent.language import LanguageModel, Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.tools import NavigationTools
from test_user_memory import worker


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("BOLCHAAL_LIVE_MEMORY_TEST"), reason="Requires local Supabase and Ollama")
async def test_live_trip_worker_and_recall(tmp_path):
    settings = Settings(checkpoint_path=str(tmp_path / "memory.sqlite3"),
                        log_file=str(tmp_path / "agent.log"), log_level="INFO")
    assert all(urlsplit(url).hostname in {"localhost", "127.0.0.1", "::1"}
               for url in (settings.supabase_url, settings.ollama_base_url, settings.embedding_base_url))
    assert not settings.groq_api_key
    worker_settings = worker.WorkerSettings(checkpoint_path=settings.checkpoint_path)
    public = settings.supabase_publishable_key.get_secret_value()
    admin = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    admin_headers = {"apikey": admin, "Authorization": f"Bearer {admin}"}
    public_headers = {"apikey": public}
    destination_id = uuid4().int % 900_000_000 + 100_000_000
    destination = {"latitude": 12.91, "longitude": 77.61}
    landmark = {"osm_type": "node", "osm_id": destination_id, "name": "BolChaal Lakeside Temple",
                "category": "temple", **destination}

    async def create_user(http):
        credentials = {"email": f"{uuid4()}@example.com", "password": f"Local-{uuid4()}"}
        created = await http.post("/auth/v1/admin/users", headers=admin_headers,
                                  json={**credentials, "email_confirm": True})
        created.raise_for_status()
        login = await http.post("/auth/v1/token", params={"grant_type": "password"},
                                headers=public_headers, json=credentials)
        login.raise_for_status()
        return created.json()["id"], f"Bearer {login.json()['access_token']}"

    def osrm(request):
        coordinates = [list(map(float, pair.split(",")))
                       for pair in request.url.path.rsplit("/", 1)[-1].split(";")]
        start, end = coordinates
        return httpx.Response(200, json={
            "code": "Ok",
            "routes": [{"distance": 160, "duration": 40,
                        "geometry": {"coordinates": coordinates},
                        "legs": [{"steps": [
                            {"distance": 160, "duration": 40, "maneuver": {"type": "depart", "location": start}},
                            {"distance": 0, "duration": 0, "maneuver": {"type": "arrive", "location": end}},
                        ]}]}],
        })

    get_settings.cache_clear()
    async with httpx.AsyncClient(base_url=settings.supabase_url, timeout=15) as supabase:
        users = []
        try:
            for _ in range(2):
                users.append(await create_user(supabase))
            seeded = await supabase.post("/rest/v1/landmarks", headers=admin_headers, json=landmark)
            seeded.raise_for_status()
            backend = create_backend()
            async with backend.router.lifespan_context(backend), httpx.AsyncClient(
                transport=httpx.MockTransport(osrm), base_url="http://osrm.local",
            ) as routing, httpx.AsyncClient(
                transport=httpx.ASGITransport(app=backend), base_url="http://backend.local",
            ) as backend_client:
                backend.state.http = routing
                application = create_app(settings, NavigationTools(backend_client))
                async with application.router.lifespan_context(application), httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=application), base_url="http://agent.local",
                ) as agent:
                    async def turn(session, bearer, *, stream=False, **data):
                        result = await agent.post("/agent/turn" + ("/stream" if stream else ""),
                            headers={"Authorization": bearer},
                            json={"sessionId": session, "turnId": str(uuid4()), **data})
                        result.raise_for_status()
                        if stream:
                            frames = [json.loads(line[6:])["payload"] for line in result.text.splitlines()
                                      if line.startswith("data: ")]
                            return frames[-1]
                        return result.json()

                    (owner, bearer), (_, other_bearer) = users
                    session = str(uuid4())
                    first = await turn(session, bearer, stream=True, text="Take me to BolChaal Lakeside Temple",
                                       coordinates={"latitude": 12.91, "longitude": 77.6085})
                    assert first["status"] == "route_ready", first
                    assert first["destination"]["id"] == f"node:{destination_id}"
                    started = await turn(session, bearer, event="navigation_start")
                    assert started["status"] == "navigation_active"
                    arrived = await turn(session, bearer, event="navigation_update",
                                         coordinates=destination, accuracy=3, speed=1)
                    assert arrived["status"] == "arrived", arrived
                    print("Live sign-in, streamed route, and arrival passed", flush=True)

                    async with aiosqlite.connect(settings.checkpoint_path) as db:
                        db.row_factory = aiosqlite.Row
                        assert await worker.run_once(db, LanguageModel(supabase, worker_settings),
                                                     supabase, worker_settings)
                        async with db.execute("SELECT count(*) FROM memory_events WHERE user_id=?", (owner,)) as rows:
                            assert (await rows.fetchone())[0] == 0

                    async def memories(token):
                        response = await supabase.get("/rest/v1/agent_memories", params={
                            "select": "user_id,facts,embedding",
                        }, headers={**public_headers, "Authorization": token})
                        response.raise_for_status()
                        return response.json()

                    owned = await memories(bearer)
                    assert owned and all(row["user_id"] == owner for row in owned)
                    assert any(row["facts"].get("outcome") == "arrived" for row in owned)
                    assert all(len(json.loads(row["embedding"]) if isinstance(row["embedding"], str)
                                   else row["embedding"]) == 1024 for row in owned)
                    assert await memories(other_bearer) == []
                    print("Live worker write, embedding, queue cleanup and account isolation passed", flush=True)

                    new_start = {"latitude": 12.909, "longitude": 77.61}
                    recalled = await turn(str(uuid4()), bearer, coordinates=new_start,
                                          text="Take me back to the destination I arrived at on my last trip.")
                    assert recalled["status"] == "route_ready", recalled
                    assert recalled["destination"]["id"] == f"node:{destination_id}", recalled
                    assert recalled["route"]["geometry"][0] == new_start
                    other = await turn(str(uuid4()), other_bearer, coordinates=new_start,
                                       text="Take me back to the destination I arrived at on my last trip.")
                    assert other["route"] is None, other
                    print("Live memory recall and fresh routing passed", flush=True)
        finally:
            for owner, _ in users:
                response = await supabase.delete(f"/auth/v1/admin/users/{owner}", headers=admin_headers)
                response.raise_for_status()
            response = await supabase.delete("/rest/v1/landmarks", headers=admin_headers, params={
                "osm_type": "eq.node", "osm_id": f"eq.{destination_id}",
            })
            response.raise_for_status()
            get_settings.cache_clear()
