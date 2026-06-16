"""Curated model catalog + fit evaluation, merged with live installed models."""

from __future__ import annotations

import json
from pathlib import Path

from . import fit

_DATA = Path(__file__).parent / "data" / "catalog.json"


def load_catalog() -> list[dict]:
    # Not cached: a Rescan should pick up edits to catalog.json (the file is tiny).
    return json.loads(_DATA.read_text(encoding="utf-8"))


def _is_installed(catalog_id: str, installed: set[str]) -> bool:
    if catalog_id in installed:
        return True
    # Tolerate Ollama's implicit ":latest" only for tagless catalog ids (none today, but future-proof).
    if ":" not in catalog_id and f"{catalog_id}:latest" in installed:
        return True
    return False


def evaluate(hw: dict, installed: set[str], ctx: int | None = None) -> dict:
    catalog = load_catalog()
    catalog_ids = {m["id"] for m in catalog}

    rows: list[dict] = []
    covered: set[str] = set()
    for model in catalog:
        is_inst = _is_installed(model["id"], installed)
        if is_inst:
            # Record which installed NAME this curated row accounts for.
            covered.add(model["id"] if model["id"] in installed else f"{model['id']}:latest")
        scored = fit.evaluate(model, hw, ctx=ctx)
        rows.append({**model, **scored, "curated": True, "installed": is_inst})
    rows.sort(key=lambda r: (0 if r.get("role") else 1, -r["score"]))

    # Merge installed-but-not-curated models (pulled via CLI, a different tag, or any future model).
    extras = [
        {
            "id": name,
            "name": name,
            "family": name.split(":")[0],
            "params_b": None,
            "quant": "?",
            "ctx": None,
            "tags": [],
            "blurb": "Installed via Ollama (not in the curated catalog).",
            "curated": False,
            "installed": True,
            "classification": "unknown",
            "score": 0,
            "gpu_layers": 0,
            "est_total_mib": 0,
            "speed": "—",
        }
        for name in sorted(installed)
        if name not in catalog_ids and name not in covered
    ]

    return {"models": rows, "extras": extras}
