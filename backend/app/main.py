from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .errors import register_error_handlers
from .routers.language import router as language_router
from .routers.speech import router as speech_router
from .settings import get_settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    async with httpx.AsyncClient() as client:
        app.state.http = client
        if not hasattr(app.state, "groq") and settings.groq_api_key:
            from groq import AsyncGroq

            app.state.groq = AsyncGroq(api_key=settings.groq_api_key.get_secret_value())
        yield


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(title="BolChaal API", version="1.0.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(application)
    application.include_router(language_router)
    application.include_router(speech_router)

    @application.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    return application


app = create_app()

