"""SQLite FTS5 keyword index for the Library — the keyword half of hybrid retrieval.

Kept in sync explicitly from the service (not triggers). The id (ULID) is UNINDEXED, the text
is the indexed column. Batched helpers keep folder ingestion to a single transaction per file.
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
            "CREATE VIRTUAL TABLE IF NOT EXISTS library_fts USING fts5(id UNINDEXED, text)"
        )
    _ready = True


async def index_many(items: list[tuple[str, str]]) -> None:
    if not items:
        return
    await ensure()
    async with engine.begin() as conn:
        for cid, text in items:
            await conn.exec_driver_sql("DELETE FROM library_fts WHERE id = ?", (cid,))
            await conn.exec_driver_sql("INSERT INTO library_fts (id, text) VALUES (?, ?)", (cid, text))


async def remove_many(ids: list[str]) -> None:
    if not ids:
        return
    await ensure()
    async with engine.begin() as conn:
        for cid in ids:
            await conn.exec_driver_sql("DELETE FROM library_fts WHERE id = ?", (cid,))


_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "do", "does", "did", "what", "who", "whom",
    "how", "why", "when", "where", "which", "to", "of", "for", "and", "or", "in", "on", "at",
    "it", "this", "that", "i", "you", "he", "she", "they", "we", "me", "my", "your", "yours",
    "have", "has", "had", "with", "as", "be", "been", "am", "can", "could", "should", "would",
    "will", "about", "them", "their", "his", "her", "our", "us", "if", "so", "than", "then",
}


def _to_match(query: str) -> str:
    tokens = [t for t in re.findall(r"[A-Za-z0-9]+", query.lower()) if t not in _STOP and len(t) > 1]
    return " OR ".join(tokens)


async def search(query: str, k: int = 10) -> list[str]:
    await ensure()
    match = _to_match(query)
    if not match:
        return []
    async with engine.begin() as conn:
        res = await conn.exec_driver_sql(
            "SELECT id FROM library_fts WHERE library_fts MATCH ? ORDER BY bm25(library_fts) LIMIT ?",
            (match, k),
        )
        return [row[0] for row in res.fetchall()]
