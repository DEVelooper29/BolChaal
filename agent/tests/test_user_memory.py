import importlib.util
import json
import sqlite3
from pathlib import Path
from uuid import uuid4

import aiosqlite
import httpx
import pytest
from fastapi.testclient import TestClient

from bolchaal_agent.language import Settings
from bolchaal_agent.main import create_app
from bolchaal_agent.memory import SCHEMA, Recall
from bolchaal_agent.models import Intent
from test_agent import START, Tools
from test_streaming import read_events

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("memory_worker", ROOT / "agent memory" / "worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


def test_signed_in_turns_isolate_trip_and_share_dialogue(tmp_path):
    users = {"first": str(uuid4()), "second": str(uuid4())}
    requests = []

    def provider(request):
        name = request.headers["authorization"].removeprefix("Bearer ")
        if name == "outage":
            return httpx.Response(503)
        if request.url.path == "/auth/v1/user" and name in users:
            return httpx.Response(200, json={"id": users[name], "role": "authenticated"})
        return httpx.Response(401)

    class Model:
        async def interpret(self, text, choices, query, language, **kwargs):
            requests.append((text, kwargs["context"]["recent"]))
            if text.startswith("Take me"):
                return Intent(action="navigate", destination="Temple", responseLanguage=language)
            return Intent(action="chat", responseLanguage=language, reply="Okay.")

    path = str(tmp_path / "shared.db")
    app = create_app(Settings(checkpoint_path=path, log_file=str(tmp_path / "agent.log"),
                              supabase_url="http://local.test", supabase_publishable_key="public"),
                     Tools([0.9]), Model())
    with TestClient(app) as client:
        transport = httpx.MockTransport(provider)
        providers = httpx.AsyncClient(transport=transport)
        app.state.providers = providers
        session = str(uuid4())

        def turn(token, event="text", text="", reuse=None, session_id=session, suffix=""):
            payload = reuse or {"sessionId": session_id, "turnId": str(uuid4()),
                                "text": text, "event": event, "coordinates": START}
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            return client.post("/agent/turn" + suffix, json=payload, headers=headers), payload

        response, original = turn("first", text="Take me to the temple", suffix="/stream")
        final = read_events(response)[-1][1]["payload"]
        assert final["status"] == "route_ready"
        assert turn("first", reuse=original)[0].json() == final
        assert turn("expired", reuse=original, suffix="/stream")[0].status_code == 401
        assert turn("second", "restore")[0].json()["route"] is None
        assert turn("first", "navigation_start")[0].json()["status"] == "navigation_active"
        stopped = turn("first", "navigation_stop")[0]
        assert stopped.status_code == 200
        assert stopped.json()["route"] is None and stopped.json()["destination"] is None
        assert turn("first", text="What did we discuss?", session_id=str(uuid4()))[0].status_code == 200
        recent = requests[-1][1]
        assert any(item.get("human", {}).get("content") == "Take me to the temple" for item in recent)
        assert recent[-1]["facts"]["outcome"] == "stopped"
        assert "human" not in recent[-1]
        assert turn("second", text="What did we discuss?")[0].status_code == 200
        assert requests[-1][1] == []
        assert turn("expired", reuse=original)[0].status_code == 401
        assert turn("outage", reuse=original)[0].status_code == 503
        assert turn(None, "restore")[0].json()["route"] is None
        client.portal.call(providers.aclose)

    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM memory_events WHERE turn_id=?",
                          (original["turnId"],)).fetchone() == (1,)
        facts = db.execute("SELECT facts FROM memory_events WHERE terminal=1").fetchone()[0]
        assert json.loads(facts)["outcome"] == "stopped"


@pytest.mark.asyncio
@pytest.mark.parametrize(("credentials", "api_key", "authorization"), [
    ({"supabase_secret_key": "sb_secret_test", "supabase_service_role_key": "legacy"},
     "sb_secret_test", None),
    ({"supabase_service_role_key": "legacy"}, "legacy", "Bearer legacy"),
    ({"supabase_publishable_key": "public", "memory_supabase_write_token": "worker-only"},
     "public", "Bearer worker-only"),
])
async def test_worker_keeps_claimed_rows_readable_and_replays_prepared_batch(
    tmp_path, credentials, api_key, authorization,
):
    owner, other, trip = (str(uuid4()) for _ in range(3))
    settings = worker.WorkerSettings(
        supabase_url="http://supabase.test", embedding_api_key="test-tunnel-key", **credentials,
    )
    sent = []
    generated = []

    def respond(request):
        if request.url.path in {"/api/tags", "/api/embed"}:
            assert request.headers["X-API-Key"] == "test-tunnel-key"
        else:
            assert "X-API-Key" not in request.headers
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": settings.embedding_model, "digest": "id"}]})
        if request.url.path == "/api/embed":
            return httpx.Response(200, json={"embeddings": [[1.0] * 1024]})
        sent.append(json.loads(request.content))
        assert request.headers["apikey"] == api_key
        assert request.headers.get("authorization") == authorization
        return httpx.Response(503 if len(sent) == 1 else 201)

    class Model:
        async def generate(self, schema, prompt, data):
            generated.append(data)
            return schema(memories=[{"summary": "Trip to Temple past Bakery."}])

    async with aiosqlite.connect(tmp_path / "memory.db") as db, httpx.AsyncClient(
        transport=httpx.MockTransport(respond),
    ) as http:
        db.row_factory = aiosqlite.Row
        await db.executescript(SCHEMA)

        async def insert(user, at, terminal=False):
            dialogue = {"human": {"content": "Temple", "coordinates": START},
                        "assistant": {"content": "We are going to the temple."}}
            facts = {"trip_id": trip, "outcome": "stopped" if terminal else "in_progress",
                     "destination": {"id": "node:1", "name": "Temple"},
                     "passed_landmarks": [{"id": "node:2", "name": "Bakery"}]}
            await db.execute(
                """INSERT INTO memory_events(user_id,session_id,trip_id,turn_id,created_at,dialogue,facts,terminal)
                   VALUES (?, 'session', ?, ?, ?, ?, ?, ?)""",
                (user, trip, str(uuid4()), at, json.dumps(dialogue), json.dumps(facts), terminal),
            )
            await db.commit()

        await insert(owner, 0)
        assert await worker.claim(db, worker.TWO_HOURS - 1) is None
        with pytest.raises(httpx.HTTPStatusError):
            await worker.run_once(db, Model(), http, settings, now=worker.TWO_HOURS)
        recall = Recall(db, http, settings, owner, "Bearer user")
        assert len(await recall.recent()) == 1
        assert not await Recall(db, http, settings, other, "Bearer other").recent()
        await insert(owner, worker.TWO_HOURS + 1, terminal=True)
        assert await worker.run_once(db, Model(), http, settings, now=worker.TWO_HOURS + 1)
        assert len(generated) == 1
        assert sent[0] == sent[1]
        assert len(await recall.recent()) == 1
        assert await worker.run_once(db, Model(), http, settings, now=worker.TWO_HOURS + 1)
        assert sent[-1][0]["facts"]["outcome"] == "stopped"
        assert sent[-1][0]["facts"]["passed_landmarks"] == [{"id": "node:2", "name": "Bakery"}]
        assert not await recall.recent()
        assert not await worker.run_once(db, Model(), http, settings, now=worker.TWO_HOURS + 2)


@pytest.mark.parametrize("latest_visit", [False, True])
def test_recalled_catalog_id_routes_from_current_location(tmp_path, latest_visit):
    owner = str(uuid4())
    user_token = "Bearer signed-in"
    seen = []

    def provider(request):
        if request.url.path == "/auth/v1/user":
            return httpx.Response(200, json={"id": owner, "role": "authenticated"})
        if request.url.path == "/api/tags":
            return httpx.Response(503)
        assert request.headers["authorization"] == user_token
        if latest_visit:
            assert request.url.path == "/rest/v1/agent_memories"
            assert request.url.params["facts->>outcome"] == "eq.arrived"
            assert request.url.params["user_id"] == f"eq.{owner}"
            if seen:
                assert request.url.params.get_list("source_to") == [
                    "gte.2026-11-30T00:00:00+05:30", "lt.2026-12-07T00:00:00+05:30",
                ]
        else:
            assert request.url.path == "/rest/v1/rpc/search_agent_memories"
            assert "user_id" not in json.loads(request.content)
        seen.append("saved")
        return httpx.Response(200, json=[{
            "batch_id": str(uuid4()), "summary": "Arrived at Temple after passing Bakery",
            "facts": {"destination": {"id": "node:7", "name": "Temple"},
                      "passed_landmarks": [{"id": "node:9", "name": "Bakery"}],
                      "outcome": "arrived",
                      "nearby_landmarks": [{"id": "node:10", "name": "Library"}]},
        }])

    class Model:
        async def interpret(self, text, choices, previous_query, language, **kwargs):
            context = kwargs["context"]
            if text == "Take me to Temple":
                return Intent(action="navigate", destination="Temple", responseLanguage=language)
            if not context.get("savedEvidence"):
                if context["recallAvailable"] == "saved_only":
                    return Intent(action="clarify", reply="Which place?", responseLanguage=language)
                return Intent(action="recall_memory", memoryQuery="Temple Bakery",
                              latestVisit=latest_visit, responseLanguage=language,
                              afterTime="2026-11-30T00:00:00+05:30" if text.startswith("Where") else None,
                              beforeTime="2026-12-07T00:00:00+05:30" if text.startswith("Where") else None)
            if text.startswith("Where"):
                return Intent(action="chat", memoryPlaceId="node:7",
                              reply="You visited Temple (node:7).", responseLanguage=language)
            return Intent(action="navigate", memoryPlaceId="node:7", responseLanguage=language)

    class RecallTools(Tools):
        async def place_by_id(self, place_id):
            from bolchaal_agent.models import Place

            assert place_id == "node:7"
            return Place(id=place_id, name="Temple", latitude=12.8, longitude=77.5, source="bolchaal")

    settings = Settings(checkpoint_path=str(tmp_path / "state.db"), log_file=str(tmp_path / "agent.log"),
                        supabase_url="http://local.test", supabase_publishable_key="public")
    with TestClient(create_app(settings, RecallTools([0.9]), Model())) as client:
        providers = httpx.AsyncClient(transport=httpx.MockTransport(provider))
        client.app.state.providers = providers
        headers = {"Authorization": user_token}
        named = client.post("/agent/turn", json={
            "sessionId": str(uuid4()), "turnId": str(uuid4()), "coordinates": START,
            "text": "Take me to Temple",
        }, headers=headers)
        assert named.json()["status"] == "route_ready"
        assert not seen
        new_start = {"latitude": 12.95, "longitude": 77.68}
        recalled = client.post("/agent/turn", json={
            "sessionId": str(uuid4()), "turnId": str(uuid4()), "coordinates": new_start,
            "text": ("Take me back to the last place I visited" if latest_visit
                     else "Take me back to the temple after passing the bakery"),
        }, headers=headers)
        assert seen == ["saved"]
        assert recalled.json()["destination"]["id"] == "node:7"
        assert recalled.json()["route"]["geometry"][0] == new_start
        if latest_visit:
            answer = client.post("/agent/turn", json={
                "sessionId": str(uuid4()), "turnId": str(uuid4()),
                "text": "Where did I go last week?",
            }, headers=headers)
            assert answer.json()["reply"] == "You visited Temple near Library."
        client.portal.call(providers.aclose)
