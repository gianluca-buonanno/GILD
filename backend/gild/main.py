"""GILD FastAPI app.

Dev: serves the API on :8000; the Next dev server (:3000) hits it directly (CORS) for clean
SSE. Run mode: also serves the pre-built Next static export with SPA fallback, so the whole
app is one process on http://127.0.0.1:8000.
"""

from __future__ import annotations

import sys
import tomllib
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import get_settings
from .db.migrate import init_db
from .db.settings import get_setting, set_setting
from .kernel.loader import discover
from .kernel.registry import ProviderRegistry
from .kernel.routes import router as kernel_router
from .log import get_logger, setup_logging
from .mcp.client import connect_servers, load_config
from .net import make_client, set_offline
from . import redact
from .paths import ensure_dirs
from .providers.ollama import OllamaProvider
from .providers.openai_compat import OpenAICompatProvider
from .tools.base import ToolRegistry
from .tools.builtin import build_core_tools

settings = get_settings()
log = get_logger("gild.main")

# In a PyInstaller build, code + bundled data live under sys._MEIPASS (not the repo tree).
if getattr(sys, "frozen", False):
    _BUNDLE = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    _REPO_ROOT = _BUNDLE
    _STATIC = _BUNDLE / "gild" / "static"
else:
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

    tools = ToolRegistry()
    tools.register_all(build_core_tools())
    for _m in MANIFESTS:
        tools.register_all(getattr(_m, "tools", []) or [])
    app.state.tools = tools
    app.state.manifests = MANIFESTS

    await init_db()

    # Restore the persisted network mode (defaults from config on first run).
    offline = bool(await get_setting("network.offline", settings.offline))
    # The hold-to-lock gesture was removed. Anyone who left it ON would otherwise be stranded:
    # POST /network used to 409 while locked, and there is no longer any UI to unlock it. Clear
    # the persisted flag once so the switch always works.
    if await get_setting("network.locked", False):
        await set_setting("network.locked", False)
    set_offline(offline)
    redact.apply_settings(await get_setting("redact", None))

    # Connect external MCP servers (if any configured) and register their tools.
    app.state.mcp_stack = AsyncExitStack()
    try:
        mcp_count = await connect_servers(load_config(), tools, app.state.mcp_stack)
    except Exception as exc:  # noqa: BLE001
        log.warning("MCP init failed: %s", exc)
        mcp_count = 0

    # In-process scheduler for reminders + cron-style agent tasks (Phase 5).
    scheduler = AsyncIOScheduler()
    scheduler.start()
    app.state.scheduler = scheduler
    for _m in MANIFESTS:
        _setup = getattr(_m, "setup", None)
        if _setup:
            try:
                await _setup(app)
            except Exception as exc:  # noqa: BLE001
                log.warning("module '%s' setup failed: %s", _m.id, exc)

    log.info(
        "GILD ready — modules: %s | tools: %d (+%d MCP) | offline=%s",
        [m.id for m in MANIFESTS],
        len(tools.all()),
        mcp_count,
        offline,
    )
    try:
        yield
    finally:
        try:
            app.state.scheduler.shutdown(wait=False)
        except Exception:
            pass
        await app.state.mcp_stack.aclose()
        await app.state.http.aclose()


app = FastAPI(title="GILD", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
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
