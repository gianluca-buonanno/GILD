"""Application settings (pydantic-settings). Env vars are prefixed GILD_."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GILD_", extra="ignore")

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
    # …plus any loopback or private-LAN origin on any port. `next dev` advertises a Network URL
    # (e.g. http://10.0.0.113:3000) alongside localhost, and opening THAT made every API call fail
    # CORS while the page itself loaded fine — which looks like "the backend is down" rather than
    # "this origin is rejected". The server binds 127.0.0.1 only, so nothing off-machine can reach
    # it regardless of what this permits; widening the origin list adds no real exposure.
    cors_origin_regex: str = (
        r"^http://("
        r"localhost|127\.\d+\.\d+\.\d+|\[::1\]|"
        r"10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+"
        r")(:\d+)?$"
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
