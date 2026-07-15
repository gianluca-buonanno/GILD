"""/api/kernel/* — module registry, capabilities, providers/models, health, network mode."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .. import redact
from ..db.settings import set_setting
from ..net import get_locked, get_offline, set_locked, set_offline
from ..notify import list_unread, mark_all_read, mark_read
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


class LockBody(BaseModel):
    locked: bool


def _network_state() -> dict:
    return {"offline": get_offline(), "locked": get_locked()}


@router.get("/network")
async def network() -> dict:
    return _network_state()


@router.post("/network")
async def set_network(body: NetworkBody) -> dict:
    if get_locked():
        raise HTTPException(status_code=409, detail="Network mode is locked. Unlock it first.")
    set_offline(body.offline)
    await set_setting("network.offline", body.offline)
    return _network_state()


@router.post("/network/lock")
async def set_network_lock(body: LockBody) -> dict:
    # The hold-to-confirm gesture is the client-side gate; the server records the result
    # and (when locked) refuses mode changes via POST /network.
    set_locked(body.locked)
    await set_setting("network.locked", body.locked)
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
