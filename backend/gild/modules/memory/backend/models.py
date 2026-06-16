"""Memory persistence: SQLite is the source of truth (vectors + FTS are derived indexes)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class MemoryItem(IDModel, table=True):
    __tablename__ = "memory_items"

    kind: str = "fact"  # fact | preference | goal | summary | note
    text: str
    source: str | None = None  # "manual" | "distill:<session>" | "import" | ...
    session_id: str | None = Field(default=None, index=True)
    pinned: bool = False
