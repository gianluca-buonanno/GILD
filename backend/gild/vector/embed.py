"""Embeddings via fastembed (ONNX CPU) — keeps all 16 GB VRAM for the LLM.

Model + cache live under GILD_HOME/models/embed (offline after first fetch). The model is
lazy-loaded once; callers in async code should wrap `embed` in `run_in_threadpool`.
"""

from __future__ import annotations

import os
from functools import lru_cache

from ..paths import MODELS_EMBED_DIR

MODEL_NAME = "BAAI/bge-small-en-v1.5"
DIM = 384


@lru_cache(maxsize=1)
def _model():
    MODELS_EMBED_DIR.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("FASTEMBED_CACHE_PATH", str(MODELS_EMBED_DIR))
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    from fastembed import TextEmbedding

    return TextEmbedding(model_name=MODEL_NAME, cache_dir=str(MODELS_EMBED_DIR))


def embed(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    return [v.tolist() for v in _model().embed(list(texts))]


def embed_one(text: str) -> list[float]:
    return embed([text])[0]
