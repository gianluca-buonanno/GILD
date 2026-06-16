"""Pure fit scorer.

Classifies a model against live hardware as fits_gpu / hybrid_offload / cpu_only / wont_run.

Effective GPU budget (ARCHITECTURE 4.3) accounts for the Windows WDDM idle reserve so the grid
isn't over-optimistic on a clean boot, and never assumes more than what's actually free:

    budget = min(vram_free, vram_total - IDLE_RESERVE) - MARGIN   (~13.0 GiB on a 16 GB card)

A model only counts as hybrid_offload if a *useful* fraction of its layers land on the GPU;
otherwise it's cpu_only (this is why a 70B reads CPU/batch rather than a token hybrid).
"""

from __future__ import annotations

from . import sizing

IDLE_RESERVE_MIB = 2800  # measured WDDM/desktop VRAM baseline on a 16 GB card
MARGIN_MIB = 512  # safety margin against silent spillover
MIN_HYBRID_FRAC = 0.25  # below this share of layers on GPU, prefer cpu_only over a token hybrid


def effective_budget_mib(vram_total: int, vram_free: int, margin_mib: int = MARGIN_MIB) -> int:
    return max(0, min(vram_free, vram_total - IDLE_RESERVE_MIB) - margin_mib)


def _speed(klass: str, params_b: float) -> str:
    if klass == "fits_gpu":
        if params_b <= 8:
            return "fast"
        if params_b <= 15:
            return "quick"
        return "steady"
    if klass == "hybrid_offload":
        return "slow"
    if klass == "cpu_only":
        return "very slow"
    return "—"


def evaluate(model: dict, hw: dict, ctx: int | None = None, margin_mib: int = MARGIN_MIB) -> dict:
    fp = sizing.footprint(model, ctx)
    gpus = hw.get("gpus") or []
    vram_free = gpus[0]["vram_free_mib"] if gpus else 0
    vram_total = gpus[0]["vram_total_mib"] if gpus else 0
    ram_avail = (hw.get("ram") or {}).get("available_mib", 0)

    budget = effective_budget_mib(vram_total, vram_free, margin_mib)
    total = fp["total_mib"]
    n_layers = int(model["n_layers"])
    per_layer = fp["weights_mib"] / n_layers if n_layers else fp["weights_mib"]

    if total <= budget:
        klass, gpu_layers = "fits_gpu", n_layers
    else:
        room_for_layers = budget - fp["kv_mib"] - fp["overhead_mib"]
        gpu_layers = int(room_for_layers // per_layer) if per_layer > 0 else 0
        gpu_layers = max(0, min(gpu_layers, n_layers - 1))
        frac = gpu_layers / n_layers if n_layers else 0.0
        if gpu_layers >= 1 and frac >= MIN_HYBRID_FRAC and total <= ram_avail + budget:
            klass = "hybrid_offload"
        elif total <= ram_avail:
            klass, gpu_layers = "cpu_only", 0
        else:
            klass, gpu_layers = "wont_run", 0

    params = float(model["params_b"])
    quality = min(1.0, params / 32.0)
    if klass == "fits_gpu":
        headroom = (budget - total) / budget if budget > 0 else 0.0
        score = 60 + 25 * quality + 15 * max(0.0, min(1.0, headroom))
    elif klass == "hybrid_offload":
        frac = gpu_layers / n_layers if n_layers else 0.0
        score = 35 + 20 * quality + 10 * frac
    elif klass == "cpu_only":
        score = 18 + 12 * quality
    else:
        score = 0.0

    return {
        "classification": klass,
        "score": round(score),
        "gpu_layers": gpu_layers,
        "est_total_mib": round(total),
        "est_weights_mib": round(fp["weights_mib"]),
        "est_kv_mib": round(fp["kv_mib"]),
        "speed": _speed(klass, params),
        "ctx": fp["ctx"],
        "budget_mib": budget,
        "vram_free_mib": vram_free,
        "vram_total_mib": vram_total,
    }
