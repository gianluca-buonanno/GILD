"""Shared vision-model selection: capability ranking + a persisted user preference.

Both Screen Sage and Documents OCR resolve their vision model through here, so choosing a model
once applies everywhere. Installed vision-capable models are ranked by OCR/general quality; the
user's explicit choice (persisted setting "vision.model") always wins while it stays installed.
"""

from __future__ import annotations

from typing import Any

from gild.db.settings import get_setting, set_setting

_PREF_KEY = "vision.model"

# Best → worst for OCR + general vision quality (substring match on the model id).
_RANK = (
    "qwen3-vl", "qwen3vl", "qwen2.5-vl", "qwen2.5vl", "internvl",
    "llama3.2-vision", "minicpm-v", "gemma3", "llava", "moondream",
)


# Models that failed to LOAD this session (e.g. an architecture the installed Ollama can't run,
# like 'mllama' for llama3.2-vision on older Ollama) — excluded from selection so we fall back.
_broken: set[str] = set()


def mark_broken(model: str | None) -> None:
    if model:
        _broken.add(model)


def rank_key(model_id: str) -> int:
    m = (model_id or "").lower()
    for i, fam in enumerate(_RANK):
        if fam in m:
            return i
    return len(_RANK)  # an unrecognised vision model sorts after the known families


async def list_vision(provider: Any) -> list[dict]:
    """Installed vision-capable models, strongest first (models known-broken this session excluded)."""
    if provider is None:
        return []
    try:
        models = await provider.list_models()
    except Exception:
        return []
    out: list[dict] = []
    for mi in models:
        if mi.id in _broken:
            continue
        try:
            if await provider.supports_vision(mi.id):
                out.append({"id": mi.id, "name": mi.name})
        except Exception:
            continue
    out.sort(key=lambda x: rank_key(x["id"]))
    return out


async def preferred_model(provider: Any) -> str | None:
    """The vision model to use: the saved choice if still installed, else the strongest installed."""
    vms = await list_vision(provider)
    ids = {v["id"] for v in vms}
    saved = await get_setting(_PREF_KEY, None)
    if isinstance(saved, str) and saved in ids:
        return saved
    return vms[0]["id"] if vms else None


async def get_preference() -> str | None:
    v = await get_setting(_PREF_KEY, None)
    return v if isinstance(v, str) else None


async def set_preferred(model: str | None) -> None:
    await set_setting(_PREF_KEY, model)
