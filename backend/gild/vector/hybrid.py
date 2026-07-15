"""Shared hybrid recall: embed the query, fuse LanceDB vector hits with FTS keyword hits via RRF.

The one retrieval core used by every module (memory, documents, …). Returns the fused top-k row
ids; each caller hydrates the full rows from ITS OWN source-of-truth table (memories vs. chunks),
which is the only part that differs between modules.
"""

from __future__ import annotations

from starlette.concurrency import run_in_threadpool

from . import embed as embedder
from .fts import FtsIndex
from .recall import rrf_fuse
from .store import LanceStore


async def fused_ids(store: LanceStore, collection: str, fts: FtsIndex, query: str, k: int, over: int = 3) -> list[str]:
    """Top-k row ids by hybrid vector+keyword recall. `over` widens each arm before fusion."""
    if not query.strip():
        return []
    qvec = await run_in_threadpool(embedder.embed_one, query)
    raw = await run_in_threadpool(store.search, collection, qvec, k * over)
    vector_hits = [h["id"] for h in raw]
    keyword_hits = await fts.search(query, k * over)
    return rrf_fuse([vector_hits, keyword_hits])[:k]
