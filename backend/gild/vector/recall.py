"""Reciprocal Rank Fusion — fuse vector (LanceDB) and keyword (FTS5) rankings.

Pure and dependency-free so it's trivially unit-testable. RRF needs no score normalization:
each list contributes 1/(k + rank) per id; ids ranked high in multiple lists win.
"""

from __future__ import annotations

from collections.abc import Iterable


def rrf_fuse(ranked_lists: Iterable[list[str]], k: int = 60) -> list[str]:
    scores: dict[str, float] = {}
    for ranked in ranked_lists:
        for rank, doc_id in enumerate(ranked):
            scores[doc_id] = scores.get(doc_id, 0.0) + 1.0 / (k + rank + 1)
    return sorted(scores, key=lambda d: scores[d], reverse=True)
