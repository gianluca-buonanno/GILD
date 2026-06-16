"""Shared model conventions: ULID string PKs + ISO-8601 UTC timestamps."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel
from ulid import ULID


def new_ulid() -> str:
    """Time-sortable, merge-safe identifier (good for import/export)."""
    return str(ULID())


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


class IDModel(SQLModel):
    """Base for persisted entities. Subclasses set ``table=True``."""

    id: str = Field(default_factory=new_ulid, primary_key=True)
    created_at: str = Field(default_factory=utcnow, index=True)
    updated_at: str = Field(default_factory=utcnow)
