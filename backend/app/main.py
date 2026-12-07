import asyncio
from collections.abc import AsyncIterator
from time import monotonic
from uuid import UUID, uuid4
from contextlib import asynccontextmanager

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .auth import AuthenticatedUser, require_user
from .errors import register_error_handlers
from .logging import api_error, api_log, configure_file_logging, request_id
from .routers.language import router as language_router
from .routers.languages import router as languages_router
from .routers.navigation import router as navigation_router
from .routers.speech import router as speech_router
from .settings import get_settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    app.state.settings = settings
    async with httpx.AsyncClient() as client:
        app.state.http = client
        if not hasattr(app.state, "groq") and settings.groq_api_key:
            from groq import AsyncGroq

            app.state.groq = AsyncGroq(api_key=settings.groq_api_key.get_secret_value())
        privileged_key = (
            settings.supabase_secret_key or settings.supabase_service_role_key
        )
        if (
            not hasattr(app.state, "landmark_supabase")
            and settings.supabase_url
            and privileged_key
        ):
            from supabase import create_client

            app.state.landmark_supabase = create_client(
                settings.supabase_url,
                privileged_key.get_secret_value(),
            )
        if settings.semantic_search_enabled:
            from .services.embeddings import prewarm_embedding

            async with httpx.AsyncClient(
                base_url=settings.embedding_base_url.rstrip("/"),
                timeout=settings.embedding_timeout_seconds,
            ) as embedding_http:
                app.state.embedding_http = embedding_http
                warmup = (asyncio.create_task(prewarm_embedding(embedding_http, settings))
                          if settings.embedding_prewarm else None)
                try:
                    yield
                finally:
                    if warmup is not None:
                        warmup.cancel()
                        await asyncio.gather(warmup, return_exceptions=True)
                    app.state.embedding_http = None
        else:
            yield


def create_app() -> FastAPI:
    settings = get_settings()
    configure_file_logging(settings.log_file, settings.log_level)
    application = FastAPI(title="BolChaal API", version="1.0.0", lifespan=lifespan)
    application.state.settings = settings
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    @application.middleware("http")
    async def log_request(request: Request, call_next):
        try:
            trace = str(UUID(request.headers.get("X-Request-ID", "")))
        except ValueError:
            trace = str(uuid4())
        token = request_id.set(trace)
        started = monotonic()
        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = trace
            route = getattr(request.scope.get("route"), "path", "unmatched")
            api_log(route, "http_completed", method=request.method, status=response.status_code,
                    duration_ms=round((monotonic() - started) * 1000))
            return response
        except Exception as exc:
            api_error("http", "http_failed", reason=type(exc).__name__)
            raise
        finally:
            request_id.reset(token)

    register_error_handlers(application)
    application.include_router(language_router)
    application.include_router(languages_router)
    application.include_router(navigation_router)
    application.include_router(speech_router)

    @application.get("/api/auth/me")
    async def authenticated_identity(user: AuthenticatedUser = Depends(require_user)) -> dict[str, str]:
        return {"id": str(user.id)}

    @application.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    return application


app = create_app()

