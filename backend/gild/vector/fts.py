"""Shared SQLite FTS5 keyword index — the keyword half of hybrid retrieval, parameterized by table.

One implementation for every module that needs keyword search (memory, documents, …). Each caller
holds its own ``FtsIndex("<name>_fts")``. Rows store the ULID id as an UNINDEXED column and the text
as the indexed column; the index is kept in sync explicitly from the owning service (not triggers).
"""

from __future__ import annotations

import re

from gild.db.engine import engine

# Common words carry no signal and would match almost everything in a small corpus.
_STOP = {
    "the", "a", "an", "is", "are", "was", "were", "do", "does", "did", "what", "who", "whom",
    "how", "why", "when", "where", "which", "to", "of", "for", "and", "or", "in", "on", "at",
    "it", "this", "that", "i", "you", "he", "she", "they", "we", "me", "my", "your", "yours",
    "have", "has", "had", "with", "as", "be", "been", "am", "can", "could", "should", "would",
    "will", "about", "them", "their", "his", "her", "our", "us", "if", "so", "than", "then",
}


def _to_match(query: str) -> str:
    # Safe FTS5 MATCH query: OR of meaningful tokens (stopwords + single chars dropped).
    tokens = [t for t in re.findall(r"[A-Za-z0-9]+", query.lower()) if t not in _STOP and len(t) > 1]
    return " OR ".join(tokens)


class FtsIndex:
    """A single FTS5 virtual table. `table` MUST be a trusted compile-time constant (it is
    interpolated into DDL/queries), never user input."""

    def __init__(self, table: str) -> None:
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", table):
            raise ValueError(f"unsafe FTS table name: {table!r}")
        self.table = table
        self._ready = False

    async def ensure(self) -> None:
        if self._ready:
            return
        async with engine.begin() as conn:
            await conn.exec_driver_sql(
                f"CREATE VIRTUAL TABLE IF NOT EXISTS {self.table} USING fts5(id UNINDEXED, text)"
            )
        self._ready = True

    async def index_many(self, items: list[tuple[str, str]]) -> None:
        if not items:
            return
        await self.ensure()
        async with engine.begin() as conn:
            for cid, text in items:
                await conn.exec_driver_sql(f"DELETE FROM {self.table} WHERE id = ?", (cid,))
                await conn.exec_driver_sql(f"INSERT INTO {self.table} (id, text) VALUES (?, ?)", (cid, text))

    async def index(self, item_id: str, text: str) -> None:
        await self.index_many([(item_id, text)])

    async def remove_many(self, ids: list[str]) -> None:
        if not ids:
            return
        await self.ensure()
        async with engine.begin() as conn:
            for cid in ids:
                await conn.exec_driver_sql(f"DELETE FROM {self.table} WHERE id = ?", (cid,))

    async def remove(self, item_id: str) -> None:
        await self.remove_many([item_id])

    async def search(self, query: str, k: int = 10) -> list[str]:
        await self.ensure()
        match = _to_match(query)
        if not match:
            return []
        async with engine.begin() as conn:
            res = await conn.exec_driver_sql(
                f"SELECT id FROM {self.table} WHERE {self.table} MATCH ? ORDER BY bm25({self.table}) LIMIT ?",
                (match, k),
            )
            return [row[0] for row in res.fetchall()]
