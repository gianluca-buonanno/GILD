"""Notes persistence."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class Note(IDModel, table=True):
    __tablename__ = "notes"

    title: str = "Untitled note"
    body: str = ""
    pinned: bool = False
    remind_at: str | None = Field(default=None, index=True)  # ISO-8601 UTC
    channel: str = "browser"  # browser | browser,ntfy | ...
    reminded: bool = False
