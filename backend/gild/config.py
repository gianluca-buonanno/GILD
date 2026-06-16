"""Application settings (pydantic-settings). Env vars are prefixed GILD_."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GILD_", extra="ignore")

    # Server
    host: str = "127.0.0.1"
    port: int = 8000
    dev: bool = True

    # Privacy: the offline kill-switch initial state. Loopback hosts are ALWAYS allowed;
    # when offline is on, the httpx layer refuses any non-loopback request.
    offline: bool = False

    # Model serving
    ollama_base_url: str = "http://127.0.0.1:11434"
    default_model: str = "llama3.2:3b"

    # Notifications (ntfy channel) — empty topic disables the ntfy push
    ntfy_server: str = "https://ntfy.sh"
    ntfy_topic: str = ""

    # Dev CORS origins (the Next dev server hits FastAPI directly for clean SSE).
    cors_origins: list[str] = [
        "http://127.0.0.1:3000",
        "http://localhost:3000",
    ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
