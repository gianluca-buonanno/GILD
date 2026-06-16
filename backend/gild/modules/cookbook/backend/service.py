"""Cookbook orchestration: probe hardware (off the event loop), evaluate the catalog."""

from __future__ import annotations

from typing import Any

from starlette.concurrency import run_in_threadpool

from . import catalog as catalog_mod
from . import hardware as hardware_mod


async def get_hardware() -> dict:
    return await run_in_threadpool(hardware_mod.probe)


async def _installed_models(app: Any) -> set[str]:
    provider = app.state.providers.get("ollama")
    if provider is None:
        return set()
    try:
        return {m.id for m in await provider.list_models()}
    except Exception:
        return set()


async def get_catalog(app: Any, ctx: int | None = None) -> dict:
    hw = await run_in_threadpool(hardware_mod.probe)
    installed = await _installed_models(app)
    result = catalog_mod.evaluate(hw, installed, ctx=ctx)
    return {"hardware": hw, "models": result["models"], "extras": result["extras"]}
