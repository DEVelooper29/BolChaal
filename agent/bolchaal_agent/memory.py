"""SQLite exchange log and scoped, read-only personal recall."""
import json
import math
import re
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime
from time import time

import httpx

SCHEMA = """
CREATE TABLE IF NOT EXISTS memory_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    trip_id TEXT,
    turn_id TEXT NOT NULL,
    created_at REAL NOT NULL,
    dialogue TEXT,
    facts TEXT,
    terminal INTEGER NOT NULL DEFAULT 0,
    event_kind TEXT NOT NULL DEFAULT 'exchange',
    batch_id TEXT,
    UNIQUE(user_id, session_id, turn_id, event_kind)
);
CREATE INDEX IF NOT EXISTS memory_events_owner ON memory_events(user_id, id);
CREATE TABLE IF NOT EXISTS memory_batches (
    id TEXT PRIMARY KEY,
    prepared TEXT
);
"""

DIMENSIONS = 1024
CONTEXT_CHARS = 12000


async def embed(http, settings, text):
    url = settings.embedding_base_url.rstrip("/")
    api_key = settings.embedding_api_key.get_secret_value() if settings.embedding_api_key else ""
    headers = {"X-API-Key": api_key} if api_key else None
    tags = await http.get(url + "/api/tags", headers=headers, timeout=settings.embedding_timeout_seconds)
    tags.raise_for_status()
    digest = next((item.get("digest") for item in tags.json()["models"]
                   if settings.embedding_model in (item.get("name"), item.get("model"))), None)
    if not digest or (settings.embedding_model_digest and digest != settings.embedding_model_digest):
        raise ValueError("Embedding model digest missing or mismatched")
    response = await http.post(url + "/api/embed", json={
        "model": settings.embedding_model, "input": [text], "truncate": False,
    }, headers=headers, timeout=settings.embedding_timeout_seconds)
    response.raise_for_status()
    vectors = response.json()["embeddings"]
    if len(vectors) != 1 or len(vectors[0]) != DIMENSIONS:
        raise ValueError("Unexpected embedding dimensions")
    vector = [float(value) for value in vectors[0]]
    if not all(math.isfinite(value) for value in vector) or not any(vector):
        raise ValueError("Invalid embedding")
    return vector, digest


async def capture(conn, user_id, session_id, turn, state, response):
    dialogue = None
    if turn.event == "text" and turn.text.strip() and response["reply"]:
        dialogue = {
            "human": {"content": turn.text, "coordinates": (
                turn.coordinates.model_dump() if turn.coordinates else None
            )},
            "assistant": {"content": response["reply"]},
        }
    terminal = state.get("ended_trip")
    current = state.get("trip_id")
    confirmed = state.get("confirmed_place")
    created_at = time()

    async def append(trip_id, dialogue, facts, *, ended=False, kind="exchange"):
        await conn.execute(
            """INSERT OR IGNORE INTO memory_events
            (user_id, session_id, trip_id, turn_id, created_at, dialogue, facts, terminal, event_kind)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (user_id, session_id, trip_id, str(turn.turnId), created_at,
             json.dumps(dialogue, ensure_ascii=False) if dialogue else None,
             json.dumps(facts, ensure_ascii=False) if facts else None, ended, kind),
        )

    if current == str(turn.turnId):
        # Link the most recent route selection to the trip. A batch already
        # claimed by the worker remains immutable.
        await conn.execute(
            """UPDATE memory_events SET trip_id=?
               WHERE user_id=? AND session_id=? AND trip_id IS NULL AND batch_id IS NULL
                 AND id >= (
                     SELECT MAX(id) FROM memory_events
                     WHERE user_id=? AND session_id=? AND trip_id IS NULL
                       AND json_extract(facts, '$.outcome')='selected'
                 )""",
            (current, user_id, session_id, user_id, session_id),
        )

    if terminal:
        await append(terminal["trip_id"], None if confirmed else dialogue, terminal,
                     ended=True, kind="terminal")
        if not confirmed:
            return
    facts = trip_facts(state) if current else None
    if confirmed and not facts:
        facts = {"destination": confirmed, "outcome": "selected"}
    if dialogue or (facts and (confirmed or state.get("trip_evidence_changed"))):
        await append(current, dialogue, facts)


def trip_facts(state, outcome="in_progress", *, accumulated=True):
    destination = state.get("destination") or {}
    passed = set(state.get("passed_checkpoint_ids") or [])
    landmarks = (state.get("route") or {}).get("landmarks") or []
    encountered = dict(state.get("trip_passed", {})) if accumulated else {}
    encountered.update({
        place["id"]: {"id": place["id"], "name": place["name"]}
        for place in landmarks if place["id"] in passed
    })
    return {
        "trip_id": state.get("trip_id"),
        "outcome": outcome,
        "destination": {key: destination.get(key) for key in ("id", "name", "category")},
        "passed_landmarks": list(encountered.values()),
        "nearby_landmarks": [
            {"id": place["id"], "name": place["name"]}
            for place in destination.get("nearby", []) if place.get("id") and place.get("name")
        ],
    }


@dataclass
class Recall:
    database: object
    http: httpx.AsyncClient
    settings: object
    user_id: str
    authorization: str
    recent_floor: int | None = None

    async def recent(self):
        rows = []
        size = 0
        async with self.database.execute(
            """SELECT id, created_at, dialogue, facts FROM memory_events
               WHERE user_id=? AND (dialogue IS NOT NULL OR terminal=1) ORDER BY id DESC""", (self.user_id,),
        ) as cursor:
            async for event_id, created_at, dialogue, facts in cursor:
                record_size = len(dialogue or '') + len(facts or '')
                if rows and size + record_size > CONTEXT_CHARS:
                    break
                rows.append({"time": created_at, **(json.loads(dialogue) if dialogue else {}),
                             "facts": json.loads(facts) if facts else None})
                size += record_size
                self.recent_floor = event_id
        return list(reversed(rows))

    async def pending(self, query, date_from=None, date_to=None):
        words = {word for word in re.findall(r"\w+", query.casefold()) if len(word) > 2}
        bounds = [parse_date(value) for value in (date_from, date_to)]
        matches = []
        async with self.database.execute(
            """SELECT id, created_at, dialogue, facts, batch_id FROM memory_events
               WHERE user_id=? ORDER BY id DESC""", (self.user_id,),
        ) as cursor:
            async for event_id, created_at, dialogue, facts, batch_id in cursor:
                if (bounds[0] is not None and created_at < bounds[0]) or (
                    bounds[1] is not None and created_at >= bounds[1]
                ):
                    continue
                if dialogue and self.recent_floor is not None and event_id >= self.recent_floor:
                    dialogue = None
                haystack = " ".join(filter(None, (dialogue, facts))).casefold()
                score = sum(word in haystack for word in words)
                if score:
                    matches.append((score, event_id, {
                        "time": created_at, "batch_id": batch_id, "exchange": json.loads(dialogue) if dialogue else None,
                        "facts": json.loads(facts) if facts else None,
                    }))
        return [item[2] for item in sorted(matches, reverse=True)[:5]]

    async def latest_visit(self, date_from=None, date_to=None):
        params = [
            ("select", "batch_id,summary,facts,source_from,source_to"),
            ("user_id", f"eq.{self.user_id}"),
            ("facts->>outcome", "eq.arrived"),
            ("order", "source_to.desc,created_at.desc"),
            ("limit", "1"),
        ]
        for operator, value in (("gte", date_from), ("lt", date_to)):
            if parse_date(value) is not None:
                params.append(("source_to", f"{operator}.{value}"))
        response = await self.http.get(
            self.settings.supabase_url.rstrip("/") + "/rest/v1/agent_memories",
            headers={"Authorization": self.authorization,
                     "apikey": self.settings.supabase_publishable_key.get_secret_value()},
            params=params, timeout=8,
        )
        response.raise_for_status()
        return response.json()

    async def saved(self, query, date_from=None, date_to=None):
        vector, digest = None, None
        try:
            vector, digest = await embed(
                self.http, self.settings, "Instruct: Retrieve relevant navigation memories.\nQuery: " + query,
            )
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            pass  # Exact and text recall remain available.
        response = await self.http.post(
            self.settings.supabase_url.rstrip("/") + "/rest/v1/rpc/search_agent_memories",
            headers={"Authorization": self.authorization,
                     "apikey": self.settings.supabase_publishable_key.get_secret_value()},
            json={"query_text": query, "query_embedding": vector, "query_digest": digest,
                  "query_model": self.settings.embedding_model,
                  "after_time": date_from if parse_date(date_from) is not None else None,
                  "before_time": date_to if parse_date(date_to) is not None else None}, timeout=8,
        )
        response.raise_for_status()
        return response.json()


def parse_date(value):
    if value:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed.timestamp() if parsed.tzinfo else None
        except (ValueError, OverflowError, OSError):
            pass
    return None


recall_context: ContextVar[Recall | None] = ContextVar("memory_recall", default=None)
