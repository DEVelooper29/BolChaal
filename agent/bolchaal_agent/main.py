import asyncio
import json
from contextlib import asynccontextmanager
from time import monotonic

import aiosqlite
import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from .auth import verify_user
from .memory import SCHEMA, Recall, capture, recall_context
from .graph import build_graph
from .language import LanguageModel, Settings
from .hindi import hindi_numeric_text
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
            await saver.conn.execute('PRAGMA busy_timeout=5000')
            await saver.conn.execute('PRAGMA journal_mode=WAL')
            await saver.conn.executescript(SCHEMA)
            await saver.conn.execute(
                "CREATE TABLE IF NOT EXISTS turn_replies (session TEXT, turn TEXT, "
                "request TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(session, turn))"
            )
            await saver.conn.commit()
            app.state.database = saver.conn
            app.state.providers = providers
            app.state.graph = build_graph(
                navigation or NavigationTools(backend),
                language_model or LanguageModel(providers, settings), saver,
            )
            yield

    app = FastAPI(title="BolChaal Agent", lifespan=lifespan)
    write_lock = asyncio.Lock()
    locks = [asyncio.Lock() for _ in range(256)]

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.post("/agent/turn")
    async def agent_turn(turn: Turn, authorization: str | None = Header(default=None)):
        user = await verify_user(app.state.providers, settings, authorization)
        return await run_turn(turn, user, authorization)

    @app.post("/agent/turn/stream")
    async def agent_turn_stream(turn: Turn, authorization: str | None = Header(default=None)):
        user = await verify_user(app.state.providers, settings, authorization)

        async def events():
            queue = asyncio.Queue()

            def emit(event, payload):
                queue.put_nowait((event, payload))

            async def produce():
                try:
                    response = await run_turn(turn, user, authorization, emit)
                    emit("turn_completed", response)
                except HTTPException as exc:
                    emit("turn_error", {"status": exc.status_code, "detail": str(exc.detail)})
                except Exception:
                    emit("turn_error", {"status": 500, "detail": "Navigation assistant unavailable."})
                finally:
                    queue.put_nowait(None)

            task = asyncio.create_task(produce())
            try:
                while True:
                    try:
                        item = await asyncio.wait_for(queue.get(), timeout=10)
                    except asyncio.TimeoutError:
                        yield ": keep-alive\n\n"
                        continue
                    if item is None:
                        break
                    event, payload = item
                    data = json.dumps({"turnId": str(turn.turnId), "payload": payload}, ensure_ascii=True)
                    yield f"event: {event}\ndata: {data}\n\n"
            finally:
                if not task.done():
                    task.cancel()
                await asyncio.gather(task, return_exceptions=True)

        return StreamingResponse(events(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
        })

    async def run_turn(turn, user, authorization, emit=None):
        session, turn_id = f"{user or 'guest'}:{turn.sessionId}", str(turn.turnId)
        recall = Recall(app.state.database, app.state.providers, settings, user, authorization) if user else None
        memory_token = recall_context.set(recall)
        config = {"configurable": {"thread_id": session}}
        request = turn.model_dump_json()
        token = trace_id.set(turn_id)
        started = monotonic()
        logger.info("[agent] turn_started trace=%s event=%s", turn_id, turn.event)
        try:
            def timed_emit(event, payload):
                logger.info("[perf] component=agent stage=stream.%s trace=%s elapsed_ms=%.3f", event, turn_id, (monotonic() - started) * 1000)
                emit(event, payload)

            response = await execute_turn(turn, session, turn_id, config, request, timed_emit if emit is not None else None)
            logger.info(
                "[agent] turn_completed trace=%s status=%s choices=%s has_route=%s duration_ms=%s",
                turn_id, response["status"], len(response["choices"]), bool(response["route"]),
                round((monotonic() - started) * 1000),
            )
            return response
        except Exception as exc:
            logger.warning("[agent] turn_failed trace=%s reason=%s", turn_id, type(exc).__name__)
            raise
        finally:
            logger.info("[perf] component=agent stage=turn.total trace=%s duration_ms=%.3f", turn_id, (monotonic() - started) * 1000)
            trace_id.reset(token)
            recall_context.reset(memory_token)

    async def execute_turn(turn, session, turn_id, config, request, emit=None):
        async def invoke(graph, inputs):
            if emit is None:
                return await graph.ainvoke(inputs, config)
            # Updates are emitted as graph nodes finish, not after the graph
            # returns. Only the actual route/enrich nodes can publish previews.
            destination = None
            route = None
            async for updates in graph.astream(inputs, config, stream_mode="updates"):
                for node, update in updates.items():
                    if not isinstance(update, dict):
                        continue
                    if node == "route" and update.get("next") == "enrich" and update.get("route"):
                        route = update["route"]
                        destination = update.get("destination")
                        emit("route_calculated", {"route": route, "destination": destination})
                    elif node == "enrich" and route is not None and update.get("route"):
                        emit("landmarks_ready", {"route": update["route"], "destination": destination})
            return (await graph.aget_state(config)).values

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
            original = snapshot.values.get("original_turn") or snapshot.values.get("turn") or {}
            if original.get("turnId") == turn_id:
                if Turn.model_validate(original).model_dump_json() != request:
                    raise HTTPException(409, "Turn ID already belongs to a different request.")
                state = await invoke(graph, None) if snapshot.next else snapshot.values
            else:
                if original:
                    previous_turn = Turn.model_validate(original)
                    previous_state = await graph.ainvoke(None, config) if snapshot.next else snapshot.values
                    await finalize(previous_turn, session, previous_turn.model_dump_json(), previous_state)
                data = turn.model_dump(mode="json")
                restore_ended_route = False
                route_id = (snapshot.values.get("route") or {}).get("routeId")
                if turn.event == "restore" and route_id and not snapshot.values.get("navigation_active"):
                    # Old checkpoints retained the map after stop or arrival.
                    # Match the terminal reply to the exact route in this session.
                    async with conn.execute(
                        """SELECT 1 FROM turn_replies
                           WHERE session = ? AND json_extract(response, '$.route.routeId') = ?
                             AND (json_extract(request, '$.event') = 'navigation_stop'
                                  OR json_extract(response, '$.status') = 'arrived')
                           LIMIT 1""",
                        (session, route_id),
                    ) as cursor:
                        restore_ended_route = await cursor.fetchone() is not None
                state = await invoke(graph, {
                    "turn": data, "original_turn": data,
                    "ended_trip": None, "trip_evidence_changed": False, "confirmed_place": None,
                    "restore_ended_route": restore_ended_route,
                })
            return await finalize(turn, session, request, state)

    async def finalize(turn, session, request, state):
        turn_id = str(turn.turnId)
        response = {
            "sessionId": str(turn.sessionId), "turnId": turn_id, "language": state.get("turn", {}).get("language", turn.language),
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
            "journeyReachedLandmarkIds": state.get("journey_reached_ids", []),
            "journeyDistanceMeters": state.get("journey_completed_route_distance", 0) + state.get("navigation_distance", 0),
        }
        if response["language"] == "Hindi":
            response["reply"] = hindi_numeric_text(response["reply"])
            response["speechSegments"] = [hindi_numeric_text(segment) for segment in response["speechSegments"]]
        recall = recall_context.get()

        async def save(conn):
            cursor = await conn.execute(
                "INSERT OR IGNORE INTO turn_replies VALUES (?, ?, ?, ?)",
                (session, turn_id, request, json.dumps(response)),
            )
            if cursor.rowcount and recall:
                await capture(conn, recall.user_id, str(turn.sessionId), turn, state, response)

        async with write_lock:
            if settings.checkpoint_path == ":memory:":
                await save(app.state.database)
                await app.state.database.commit()
            else:
                async with aiosqlite.connect(settings.checkpoint_path, timeout=5) as conn:
                    await save(conn)
                    await conn.commit()
        return response

    return app


app = create_app()
