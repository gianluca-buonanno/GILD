"""/api/kernel/* — module registry, capabilities, providers/models, health, network mode."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from .. import redact
from ..db.base import utcnow
from ..db.settings import get_setting, set_setting
from ..net import get_offline, set_offline
from ..notify import list_unread, mark_all_read, mark_read
from ..paths import BLOBS_DIR, DB_PATH, DOCUMENTS_DIR, GILD_HOME, VECTORS_DIR
from .capabilities import build_capabilities

router = APIRouter()


@router.get("/health")
async def health() -> dict:
    return {"ok": True}


@router.get("/modules")
async def modules(request: Request) -> list[dict]:
    items = []
    for m in request.app.state.manifests:
        if m.nav is None:
            continue
        items.append(
            {
                "id": m.id,
                "title": m.nav.title,
                "icon": m.nav.icon,
                "route": m.nav.route,
                "group": m.nav.group,
                "order": m.nav.order,
                "requires_network": m.nav.requires_network,
            }
        )
    items.sort(key=lambda x: (x["group"], x["order"], x["title"]))
    return items


@router.get("/capabilities")
async def capabilities(request: Request) -> dict:
    return await build_capabilities(request.app)


@router.get("/providers")
async def providers(request: Request) -> list[dict]:
    return [
        {"id": p.id, "label": p.label, "requires_network": p.requires_network}
        for p in request.app.state.providers.all()
    ]


@router.get("/models")
async def models(request: Request) -> list[dict]:
    out: list[dict] = []
    for p in request.app.state.providers.all():
        try:
            for mi in await p.list_models():
                out.append({"provider": p.id, **mi.model_dump()})
        except Exception:
            continue
    return out


@router.get("/hardware")
async def hardware() -> dict:
    # Real hardware probe lives in the Cookbook module (/api/m/cookbook/scan).
    return {"phase": 2, "note": "hardware probe is at /api/m/cookbook/scan"}


@router.get("/tools")
async def tools(request: Request) -> list[dict]:
    return request.app.state.tools.specs()


# ── Network mode (privacy kill-switch) ────────────────────────────────────────

class NetworkBody(BaseModel):
    offline: bool


def _network_state() -> dict:
    # `locked` is reported as a constant False for one release so an older cached UI bundle
    # doesn't crash reading it. The hold-to-lock gesture and its endpoint are gone.
    return {"offline": get_offline(), "locked": False}


@router.get("/network")
async def network() -> dict:
    return _network_state()


@router.post("/network")
async def set_network(body: NetworkBody) -> dict:
    set_offline(body.offline)
    await set_setting("network.offline", body.offline)
    return _network_state()


# ── Redaction firewall (on-device PII egress shield) ──────────────────────────


@router.get("/redact")
async def redact_get() -> dict:
    return {**redact.settings_dict(), "recent": redact.recent_events()}


class RedactSettings(BaseModel):
    enabled: bool | None = None
    mode: str | None = None
    detectors: dict[str, bool] | None = None
    terms: list[str] | None = None


@router.post("/redact")
async def redact_set(body: RedactSettings) -> dict:
    redact.apply_settings(body.model_dump(exclude_none=True))
    await set_setting("redact", redact.settings_dict())
    return {**redact.settings_dict(), "recent": redact.recent_events()}


class RedactTestBody(BaseModel):
    text: str


@router.post("/redact/test")
async def redact_test(body: RedactTestBody) -> dict:
    return redact.test(body.text)


# ── Notifications (reminders, scheduled-task results) ─────────────────────────

class ReadBody(BaseModel):
    ids: list[str] = []
    all: bool = False


@router.get("/notifications")
async def notifications() -> list[dict]:
    return await list_unread()


@router.post("/notifications/read")
async def notifications_read(body: ReadBody) -> dict:
    if body.all:
        await mark_all_read()
    elif body.ids:
        await mark_read(body.ids)
    return {"ok": True}


# ── Home: "what happened while I was away" ────────────────────────────────────
LAST_SEEN_KEY = "home.last_seen"


class LastSeenBody(BaseModel):
    at: str | None = None


@router.get("/last-seen")
async def last_seen() -> dict:
    """When GILD was last opened. Null on a fresh install, which Home treats as first run.

    Kept server-side rather than in the browser so it means "this installation" — the desktop
    shell and a browser tab are the same app, not two histories.
    """
    return {"at": await get_setting(LAST_SEEN_KEY, None)}


@router.post("/last-seen")
async def set_last_seen(body: LastSeenBody) -> dict:
    at = body.at or utcnow()
    await set_setting(LAST_SEEN_KEY, at)
    return {"at": at}


def _tool_count(app) -> int:
    """ToolRegistry exposes .all(); it is not sized directly."""
    try:
        return len(app.state.tools.all())
    except Exception:  # noqa: BLE001 — About must render even without a tool registry
        return 0


def _dir_bytes(path) -> int:
    """Recursive size, best-effort — a locked or vanished file must not break the About panel."""
    total = 0
    try:
        if path.is_file():
            return path.stat().st_size
        for p in path.rglob("*"):
            try:
                if p.is_file():
                    total += p.stat().st_size
            except OSError:
                continue
    except OSError:
        return total
    return total


@router.get("/about")
async def about(request: Request) -> dict:
    """Real facts about this installation, read live — never hardcoded strings."""
    app = request.app
    providers = getattr(app.state, "providers", None)
    provider_ids = []
    if providers is not None:
        try:
            provider_ids = [p.id for p in providers.all()]
        except Exception:  # noqa: BLE001 — About must render even if a provider misbehaves
            provider_ids = []
    return {
        "version": app.version,
        "offline": get_offline(),
        "modules": [m.id for m in app.state.manifests],
        "tools": _tool_count(app),
        "providers": provider_ids,
        "paths": {
            "home": str(GILD_HOME),
            "database": str(DB_PATH),
            "vectors": str(VECTORS_DIR),
            "blobs": str(BLOBS_DIR),
            "documents": str(DOCUMENTS_DIR),
        },
        "sizes": {
            "database": _dir_bytes(DB_PATH),
            "vectors": _dir_bytes(VECTORS_DIR),
            "blobs": _dir_bytes(BLOBS_DIR),
            "documents": _dir_bytes(DOCUMENTS_DIR),
            "total": _dir_bytes(GILD_HOME),
        },
    }
