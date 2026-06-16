"""Phase 2: unit tests for the pure sizing/fit engines + catalog merge.

Locks the calibrated picks (qwen2.5:14b=GPU, 32b=hybrid, 70b=CPU) so they're regression-proof.
"""

from __future__ import annotations

from gild.modules.cookbook.backend import catalog, fit, sizing


def _rig(free: int = 16376, total: int = 16376, ram: int = 131072) -> dict:
    return {
        "gpus": [{"vram_total_mib": total, "vram_free_mib": free, "vram_used_mib": total - free}],
        "ram": {"available_mib": ram, "total_mib": ram},
    }


def _by_id() -> dict:
    return {m["id"]: m for m in catalog.load_catalog()}


def test_bpw_normalization():
    assert sizing.bpw_for("q4_K_M") == sizing.bpw_for("q4-k-m") == 4.83
    assert sizing.bpw_for("Q8_0") == 8.5
    assert sizing.bpw_for("totally-unknown-quant") == 4.83  # default q4_K_M


def test_kv_cache_scales_linearly_with_ctx():
    small = sizing.kv_cache_bytes(32, 8, 128, 2048)
    big = sizing.kv_cache_bytes(32, 8, 128, 8192)
    assert big == 4 * small


def test_footprint_ctx_override_changes_kv():
    m = _by_id()["qwen2.5:14b"]
    small = sizing.footprint(m, 2048)
    big = sizing.footprint(m, 32768)
    assert small["ctx"] == 2048
    assert big["kv_mib"] > small["kv_mib"]
    assert big["total_mib"] > small["total_mib"]


def test_effective_budget_uses_idle_reserve():
    # Clean boot: budget ≈ total - reserve - margin (~13 GiB), NOT the full ~16 GiB free.
    b = fit.effective_budget_mib(16376, 16376)
    assert 12500 <= b <= 13200


def test_calibrated_picks():
    hw, models = _rig(), _by_id()
    assert fit.evaluate(models["qwen2.5:14b"], hw)["classification"] == "fits_gpu"

    r32 = fit.evaluate(models["qwen2.5:32b"], hw)
    assert r32["classification"] == "hybrid_offload"
    assert 0 < r32["gpu_layers"] < models["qwen2.5:32b"]["n_layers"]

    assert fit.evaluate(models["llama3.3:70b"], hw)["classification"] == "cpu_only"


def test_wont_run_when_ram_too_small():
    hw = _rig(ram=2000)
    assert fit.evaluate(_by_id()["llama3.3:70b"], hw)["classification"] == "wont_run"


def test_catalog_merges_installed_extras():
    res = catalog.evaluate(_rig(), installed={"llama3.2:3b", "some-custom:latest"})
    ids = {m["id"] for m in res["models"]}
    assert "llama3.2:3b" in ids
    assert any(m["id"] == "llama3.2:3b" and m["installed"] for m in res["models"])
    # An installed model not in the curated catalog surfaces as an "extra".
    assert any(e["id"] == "some-custom:latest" for e in res["extras"])
