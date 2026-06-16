"""SQLite FTS5 keyword index for memory — the keyword half of hybrid retrieval.

Kept in sync from the service (not triggers) so creation/sync stays simple and explicit.
The FTS5 table stores the ULID id as an UNINDEXED column and the text as the indexed column.
"""

from __future__ import annotations

import re

from gild.db.engine import engine

_ready = False


async def ensure() -> None:
    global _ready
    if _ready:
        return
    async with engine.begin() as conn:
        await conn.exec_driver_sql(
            "CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED, text)"
        )
    _ready = True


async def index(item_id: str, text: str) -> None:
    await ensure()
    async with engine.begin() as conn:
        await conn.exec_driver_sql("DELETE FROM memory_fts WHERE id = ?", (item_id,))
        await conn.exec_driver_sql(
            "INSERT INTO memory_fts (id, text) VALUES (?, ?)", (item_id, text)
        )


async def remove(item_id: str) -> None:
    await ensure()
    async with engine.begin() as conn:
        await conn.exec_driver_sql("DELETE FROM memory_fts WHERE id = ?", (item_id,))


# Common words carry no signal and would match almost everything in a memory corpus.
_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "do", "does", "did", "what", "who", "whom",
    "how", "why", "when", "where", "which", "to", "of", "for", "and", "or", "in", "on", "at",
    "it", "this", "that", "i", "you", "he", "she", "they", "we", "me", "my", "your", "yours",
    "have", "has", "had", "with", "as", "be", "been", "am", "can", "could", "should", "would",
    "will", "about", "them", "their", "his", "her", "our", "us", "if", "so", "than", "then",
}


def _to_match(query: str) -> str:
    # Safe FTS5 MATCH query: OR of meaningful tokens (stopwords + single chars dropped).
    tokens = [
        t for t in re.findall(r"[A-Za-z0-9]+", query.lower()) if t not in _STOP and len(t) > 1
    ]
    return " OR ".join(tokens)


async def search(query: str, k: int = 10) -> list[str]:
    await ensure()
    match = _to_match(query)
    if not match:
        return []
    async with engine.begin() as conn:
        res = await conn.exec_driver_sql(
            "SELECT id FROM memory_fts WHERE memory_fts MATCH ? ORDER BY bm25(memory_fts) LIMIT ?",
            (match, k),
        )
        return [row[0] for row in res.fetchall()]
