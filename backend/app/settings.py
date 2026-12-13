import json
from functools import lru_cache
from typing import Annotated

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    groq_api_key: SecretStr | None = None
    groq_llm_model: str = "openai/gpt-oss-20b"
    groq_stt_model: str = "whisper-large-v3-turbo"
    # BHASHINI credentials stay on the backend; never expose these to the browser.
    bhashini_user_id: str | None = None
    bhashini_ulca_api_key: SecretStr | None = None
    bhashini_inference_api_key: SecretStr | None = None
    bhashini_pipeline_id: str = "64392f96daac500b55c543cd"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:4b"
    semantic_search_enabled: bool = False
    embedding_base_url: str = "http://127.0.0.1:11434"
    embedding_model: str = "qwen3-embedding:0.6b"
    embedding_api_key: SecretStr | None = None
    embedding_model_digest: str | None = None
    embedding_timeout_seconds: float = Field(default=8, gt=0, le=120)
    embedding_prewarm: bool = True
    embedding_keep_alive: str = "15m"
    embedding_candidate_limit: int = Field(default=50, ge=5, le=100)
    embedding_min_similarity: float = Field(default=0.68, ge=0, le=1)
    # Optional geocoder; public OSMF requires explicit single-worker opt-in.
    nominatim_base_url: str | None = None
    nominatim_allow_public: bool = False
    nominatim_user_agent: str = "BolChaal/1.0"
    nominatim_timeout_seconds: float = Field(default=5, gt=0, le=30)
    supabase_url: str | None = None
    supabase_anon_key: SecretStr | None = None
    supabase_publishable_key: SecretStr | None = None
    supabase_secret_key: SecretStr | None = None
    supabase_service_role_key: SecretStr | None = None
    landmark_corridor_meters: float = Field(default=100.0, gt=0, le=1000)
    max_route_landmarks: int = Field(default=2000, ge=1, le=10000)
    landmark_rpc_page_size: int = Field(default=1000, ge=1, le=1000)
    osrm_base_url: str = "https://router.project-osrm.org"
    osrm_walking_base_url: str = "https://routing.openstreetmap.de/routed-foot"
    osrm_cycling_base_url: str = "https://routing.openstreetmap.de/routed-bike"
    osrm_timeout_seconds: float = Field(default=60, gt=0, le=180)
    ors_api_key: SecretStr | None = None
    ors_base_url: str = "https://api.heigit.org/openrouteservice"
    osrm_failover_timeout_seconds: float = Field(default=6, gt=0, le=15)
    ors_timeout_seconds: float = Field(default=8, gt=0, le=15)
    osrm_cooldown_seconds: float = Field(default=30, ge=0, le=300)
    nearby_landmark_radius_meters: float = Field(default=250, gt=0, le=5000)
    landmark_turn_tolerance_meters: float = Field(default=20, gt=0, le=80)
    agent_landmark_cluster_meters: float = Field(default=120, gt=0, le=1000)
    # Opt-in terminal tracing: landmark names/coordinates and route progress.
    landmark_debug_logs: bool = False
    log_file: str = "logs/backend.txt"
    log_level: str = "INFO"
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        if value.lstrip().startswith("["):
            return json.loads(value)
        return [origin.strip() for origin in value.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

