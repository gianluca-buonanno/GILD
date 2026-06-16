"""Pure VRAM footprint estimation.

footprint = weights(params x bits-per-weight[quant]) + KV-cache(GQA-aware) + overhead.
All values returned in MiB. No I/O — trivially unit-testable.
"""

from __future__ import annotations

_MIB = 1024 * 1024

# Approximate effective bits-per-weight for common GGUF quants (+ fp8/awq).
QUANT_BPW = {
    "f16": 16.0,
    "fp16": 16.0,
    "q8_0": 8.5,
    "q6_k": 6.56,
    "q5_k_m": 5.67,
    "q5_0": 5.5,
    "q4_k_m": 4.83,
    "q4_0": 4.55,
    "q3_k_m": 3.91,
    "q2_k": 3.35,
    "fp8": 8.0,
    "awq": 4.25,
}
_DEFAULT_BPW = 4.83  # q4_K_M


def bpw_for(quant: str) -> float:
    return QUANT_BPW.get(quant.lower().replace("-", "_"), _DEFAULT_BPW)


def weights_bytes(params_b: float, quant: str) -> float:
    return params_b * 1e9 * bpw_for(quant) / 8.0


def kv_cache_bytes(n_layers: int, n_kv_heads: int, head_dim: int, ctx: int, kv_bits: int = 16) -> float:
    """GQA-aware KV cache: 2 (K+V) * layers * ctx * (kv_heads * head_dim) * bytes/elem."""
    elem = kv_bits / 8.0
    return 2 * n_layers * ctx * (n_kv_heads * head_dim) * elem


def footprint(model: dict, ctx: int | None = None) -> dict:
    ctx = ctx or int(model.get("ctx", 8192))
    w = weights_bytes(float(model["params_b"]), model["quant"])
    kv = kv_cache_bytes(
        int(model["n_layers"]),
        int(model["n_kv_heads"]),
        int(model["head_dim"]),
        ctx,
    )
    overhead = 600 * _MIB + 0.06 * w  # CUDA context + activations
    total = w + kv + overhead
    return {
        "weights_mib": w / _MIB,
        "kv_mib": kv / _MIB,
        "overhead_mib": overhead / _MIB,
        "total_mib": total / _MIB,
        "ctx": ctx,
    }
