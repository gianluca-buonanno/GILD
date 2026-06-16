"""GILD FastAPI app.

Dev: serves the API on :8000; the Next dev server (:3000) hits it directly (CORS) for clean
SSE. Run mode: also serves the pre-built Next static export with SPA fallback, so the whole
app is one process on http://127.0.0.1:8000.
"""

from __future__ import annotations

import tomllib
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import get_settings
from .db.migrate import init_db
from .db.settings import get_setting
from .kernel.events import EventBus
from .kernel.jobs import JobRegistry
from .kernel.loader import discover
from .kernel.registry import ProviderRegistry, ToolRegistry
from .kernel.routes import router as kernel_router
from .log import get_logger, setup_logging
from .net import make_client, set_locked, set_offline
from .paths import ensure_dirs
from .providers.ollama import OllamaProvider
from .providers.openai_compat import OpenAICompatProvider

settings = get_settings()
log = get_logger("gild.main")

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
_STATIC = Path(__file__).resolve().parent / "static"

# Discover modules at construction so their routers mount and their tables register.
MANIFESTS = discover()


def _load_toml_providers(client, registry: ProviderRegistry) -> None:
    cfg = _REPO_ROOT / "config" / "providers.toml"
    if not cfg.exists():
        return
    try:
        data = tomllib.loads(cfg.read_text(encoding="utf-8"))
    except Exception as exc:
        log.warning("providers.toml parse error: %s", exc)
        return
    for p in data.get("provider", []):
        if p.get("kind") != "openai_compat":
            continue
        try:
            registry.register(
                OpenAICompatProvider(
                    client,
                    id=p["id"],
                    base_url=p["base_url"],
                    label=p.get("label"),
                    api_key_env=p.get("api_key_env"),
                )
            )
        except Exception as exc:
            log.warning("provider '%s' skipped: %s", p.get("id"), exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    ensure_dirs()

    app.state.http = make_client()

    providers = ProviderRegistry()
    providers.register(OllamaProvider(app.state.http, settings.ollama_base_url))
    _load_toml_providers(app.state.http, providers)
    app.state.providers = providers
    app.state.tools = ToolRegistry()
    app.state.events = EventBus()
    app.state.jobs = JobRegistry()
    app.state.manifests = MANIFESTS

    await init_db()

    # Restore the persisted network mode (defaults from config on first run).
    offline = bool(await get_setting("network.offline", settings.offline))
    locked = bool(await get_setting("network.locked", False))
    set_offline(offline)
    set_locked(locked)

    log.info(
        "GILD ready — modules: %s | offline=%s locked=%s",
        [m.id for m in MANIFESTS],
        offline,
        locked,
    )
    try:
        yield
    finally:
        await app.state.http.aclose()


app = FastAPI(title="GILD", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(kernel_router, prefix="/api/kernel", tags=["kernel"])
for _m in MANIFESTS:
    app.include_router(_m.router, prefix=f"/api/m/{_m.id}", tags=[_m.id])


@app.exception_handler(Exception)
async def _unhandled(request: Request, exc: Exception):
    log.exception("Unhandled error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"error": "internal_error", "detail": str(exc)})


# Run mode only: serve the Next static export (present after `tasks.ps1 build`).
if (_STATIC / "index.html").exists():
    _next_dir = _STATIC / "_next"
    if _next_dir.exists():
        app.mount("/_next", StaticFiles(directory=_next_dir), name="next-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def _spa(full_path: str):
        candidate = _STATIC / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(_STATIC / "index.html")
