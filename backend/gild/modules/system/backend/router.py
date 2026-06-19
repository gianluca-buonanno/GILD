"""System HTTP API, mounted at /api/m/system — live telemetry + Ollama model control."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from gild.config import get_settings
from gild.db.settings import get_setting, set_setting
from gild.kernel.activity import activity
from gild.net import get_locked, get_offline, set_offline

from . import stats

router = APIRouter()


@router.get("/stats")
async def get_stats() -> dict:
    return stats.system_stats()


@router.get("/models")
async def get_models(request: Request) -> dict:
    """Loaded (Ollama /api/ps) + installed (/api/tags) models, with VRAM and loaded flags."""
    http = request.app.state.http
    base = get_settings().ollama_base_url.rstrip("/")
    running: list[dict] = []
    installed: list[dict] = []

    try:
        r = await http.get(f"{base}/api/ps", timeout=4)
        if r.status_code == 200:
            for m in r.json().get("models", []):
                size = m.get("size") or 0
                vram = m.get("size_vram") or 0
                running.append(
                    {
                        "name": m.get("name"),
                        "size_vram_mib": vram // (1024 * 1024),
                        "size_mib": size // (1024 * 1024),
                        # Ollama reports how much of the model is actually in VRAM; if that's less
                        # than its size, the rest spilled to system RAM (the slow path).
                        "spilled": size > 0 and vram < size * 0.97,
                        "cpu_pct": round((1 - vram / size) * 100) if size > 0 else 0,
                        "expires_at": m.get("expires_at"),
                    }
                )
    except Exception:
        pass

    try:
        r = await http.get(f"{base}/api/tags", timeout=4)
        if r.status_code == 200:
            for m in r.json().get("models", []):
                d = m.get("details") or {}
                installed.append(
                    {
                        "name": m.get("name"),
                        "size_mib": (m.get("size") or 0) // (1024 * 1024),
                        "params": d.get("parameter_size"),
                        "quant": d.get("quantization_level"),
                        "family": d.get("family"),
                    }
                )
    except Exception:
        pass

    running_names = {m["name"] for m in running}
    for m in installed:
        m["loaded"] = m["name"] in running_names
    installed.sort(key=lambda x: (x.get("name") or "").lower())
    return {"running": running, "installed": installed}


class ModelBody(BaseModel):
    model: str


@router.post("/models/load")
async def load_model(body: ModelBody, request: Request) -> dict:
    """Preload a model into memory (Ollama loads on an empty-prompt generate + keep_alive)."""
    http = request.app.state.http
    base = get_settings().ollama_base_url.rstrip("/")
    ka = await get_setting("ollama.keep_alive", "15m")
    try:
        r = await http.post(
            f"{base}/api/generate",
            json={"model": body.model, "keep_alive": ka},
            timeout=180,
        )
        return {"ok": r.status_code == 200}
    except Exception as exc:  # noqa: BLE001 — report failure to the UI, don't 500
        return {"ok": False, "error": str(exc)}


@router.post("/models/unload")
async def unload_model(body: ModelBody, request: Request) -> dict:
    """Evict a model from memory (keep_alive: 0 unloads immediately)."""
    http = request.app.state.http
    base = get_settings().ollama_base_url.rstrip("/")
    try:
        r = await http.post(
            f"{base}/api/generate",
            json={"model": body.model, "keep_alive": 0},
            timeout=30,
        )
        return {"ok": r.status_code == 200}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


@router.post("/models/unload-all")
async def unload_all(request: Request) -> dict:
    """Evict every loaded model — free all VRAM in one click."""
    http = request.app.state.http
    base = get_settings().ollama_base_url.rstrip("/")
    n = 0
    try:
        r = await http.get(f"{base}/api/ps", timeout=4)
        if r.status_code == 200:
            for m in r.json().get("models", []):
                name = m.get("name")
                if not name:
                    continue
                await http.post(
                    f"{base}/api/generate", json={"model": name, "keep_alive": 0}, timeout=15
                )
                n += 1
    except Exception:  # noqa: BLE001
        pass
    return {"ok": True, "unloaded": n}


# ── Activity: what's running right now (chat/agent streams) ────────────────────


@router.get("/activity")
async def get_activity() -> dict:
    return {"active": activity.snapshot()}


class StopBody(BaseModel):
    id: str


@router.post("/activity/stop")
async def stop_activity(body: StopBody) -> dict:
    return {"ok": activity.cancel(body.id)}


# ── Control plane ─────────────────────────────────────────────────────────────


@router.get("/control")
async def get_control() -> dict:
    return {
        "offline": get_offline(),
        "locked": get_locked(),
        "keep_alive": await get_setting("ollama.keep_alive", "15m"),
    }


class ControlBody(BaseModel):
    offline: bool | None = None
    keep_alive: str | None = None


@router.post("/control")
async def set_control(body: ControlBody) -> dict:
    if body.offline is not None and not get_locked():
        set_offline(body.offline)
        await set_setting("network.offline", body.offline)
    if body.keep_alive is not None:
        await set_setting("ollama.keep_alive", body.keep_alive)
    return await get_control()
