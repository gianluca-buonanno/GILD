"""Embedded vector store (LanceDB) behind a small interface.

LanceDB stores tables as files under GILD_HOME/vectors. SQLite remains the source of truth;
these vectors are a rebuildable index (each row carries its SQLite PK in `id`).
"""

from __future__ import annotations

from typing import Any

import lancedb
import pyarrow as pa

from ..paths import VECTORS_DIR


def _quote_ids(ids: list[str]) -> str:
    return ",".join("'" + i.replace("'", "''") + "'" for i in ids)


class LanceStore:
    def __init__(self) -> None:
        self._db = None

    def _connect(self):
        if self._db is None:
            VECTORS_DIR.mkdir(parents=True, exist_ok=True)
            self._db = lancedb.connect(str(VECTORS_DIR))
        return self._db

    def _table(self, name: str, dim: int):
        db = self._connect()
        if name in db.table_names():
            return db.open_table(name)
        schema = pa.schema(
            [
                pa.field("id", pa.string()),
                pa.field("text", pa.string()),
                pa.field("vector", pa.list_(pa.float32(), dim)),
            ]
        )
        return db.create_table(name, schema=schema)

    def upsert(self, name: str, rows: list[dict[str, Any]], dim: int) -> None:
        """rows: [{id, text, vector}]. Replaces any existing rows with the same id."""
        if not rows:
            return
        tbl = self._table(name, dim)
        try:
            (
                tbl.merge_insert("id")
                .when_matched_update_all()
                .when_not_matched_insert_all()
                .execute(rows)
            )
        except Exception:
            self.delete(name, [r["id"] for r in rows])
            tbl.add(rows)

    def search(self, name: str, query_vector: list[float], k: int = 10) -> list[dict[str, Any]]:
        db = self._connect()
        if name not in db.table_names():
            return []
        return db.open_table(name).search(query_vector).limit(k).to_list()

    def delete(self, name: str, ids: list[str]) -> None:
        db = self._connect()
        if name not in db.table_names() or not ids:
            return
        db.open_table(name).delete(f"id IN ({_quote_ids(ids)})")

    def count(self, name: str) -> int:
        db = self._connect()
        if name not in db.table_names():
            return 0
        return db.open_table(name).count_rows()
