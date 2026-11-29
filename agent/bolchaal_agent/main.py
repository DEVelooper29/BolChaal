import asyncio
import json
from contextlib import asynccontextmanager
from time import monotonic

import httpx
from fastapi import FastAPI, HTTPException
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from .graph import build_graph
from .language import LanguageModel, Settings
from .logging_config import configure_file_logging
from .models import Turn
from .tools import NavigationTools, logger, trace_id


def create_app(settings=None, navigation=None, language_model=None):
    settings = settings or Settings()
    configure_file_logging(settings.log_file, settings.log_level)

    @asynccontextmanager
    async def lifespan(app):
        async with (
            httpx.AsyncClient(base_url=settings.backend_url, timeout=30) as backend,
            httpx.AsyncClient(timeout=15) as providers,
            AsyncSqliteSaver.from_conn_string(settings.checkpoint_path) as saver,
        ):
            await saver.setup()
            await saver.conn.execute(
                "CREATE TABLE IF NOT EXISTS turn_replies (session TEXT, turn TEXT, "
                "request TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(session, turn))"
            )
            await saver.conn.commit()
            app.state.database = saver.conn
            app.state.graph = build_graph(
                navigation or NavigationTools(backend),
                language_model or LanguageModel(providers, settings), saver,
            )
            yield

    app = FastAPI(title="BolChaal Agent", lifespan=lifespan)
    locks = [asyncio.Lock() for _ in range(256)]

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.post("/agent/turn")
    async def agent_turn(turn: Turn):
        session, turn_id = str(turn.sessionId), str(turn.turnId)
        config = {"configurable": {"thread_id": session}}
        request = turn.model_dump_json()
        token = trace_id.set(turn_id)
        started = monotonic()
        logger.info("[agent] turn_started trace=%s event=%s", turn_id, turn.event)
        logger.debug("[agent] turn_input trace=%s payload=%r", turn_id, turn.model_dump(mode="json"))
        try:
            response = await execute_turn(turn, session, turn_id, config, request)
            logger.info(
                "[agent] turn_completed trace=%s status=%s choices=%s has_route=%s duration_ms=%s",
                turn_id, response["status"], len(response["choices"]), bool(response["route"]),
                round((monotonic() - started) * 1000),
            )
            logger.debug("[agent] turn_response trace=%s payload=%r", turn_id, response)
            return response
        except Exception as exc:
            logger.warning("[agent] turn_failed trace=%s reason=%s", turn_id, type(exc).__name__)
            raise
        finally:
            trace_id.reset(token)

    async def execute_turn(turn, session, turn_id, config, request):
        async with locks[hash(session) % len(locks)]:
            conn = app.state.database
            async with conn.execute(
                "SELECT request, response FROM turn_replies WHERE session=? AND turn=?",
                (session, turn_id),
            ) as cursor:
                cached = await cursor.fetchone()
            if cached:
                if cached[0] != request:
                    raise HTTPException(409, "Turn ID already belongs to a different request.")
                logger.info("[agent] cached_reply trace=%s", turn_id)
                return json.loads(cached[1])
            graph = app.state.graph
            snapshot = await graph.aget_state(config)
            previous = snapshot.values.get("turn") or {}
            if previous.get("turnId") == turn_id:
                if previous != turn.model_dump(mode="json"):
                    raise HTTPException(409, "Turn ID already belongs to a different request.")
                state = await graph.ainvoke(None, config) if snapshot.next else snapshot.values
            else:
                if snapshot.next:
                    await graph.ainvoke(None, config)
                state = await graph.ainvoke({"turn": turn.model_dump(mode="json")}, config)
            response = {
                "sessionId": session, "turnId": turn_id, "language": state.get("turn", {}).get("language", turn.language),
                "status": state.get("status", "reply"),
                "reply": state.get("reply", ""),
                "speechSegments": state.get("speech_segments", []),
                "navigationEvent": state.get("navigation_event") or None,
                "landmarkDeadline": state.get("landmark_deadline") if state.get("navigation_event", "").startswith("checkpoint_") else None,
                "choices": state.get("choices", []) if state.get("choice_id") else [],
                "choiceSetId": state.get("choice_id") or None,
                "destination": state.get("destination"), "route": state.get("route"),
                "start": state.get("start"),
                "needsLocation": state.get("status") == "missing_input" and state.get("needs_location", False),
                "retryAvailable": bool(state.get("retry")),
            }
            await conn.execute("INSERT INTO turn_replies VALUES (?, ?, ?, ?)",
                               (session, turn_id, request, json.dumps(response)))
            await conn.commit()
            return response

    return app


app = create_app()
