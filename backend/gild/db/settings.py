"""Tiny persisted key-value settings store (SQLite). Values are JSON-encoded.

Used for app-level state that must survive restarts (e.g. the network mode + lock).
"""

from __future__ import annotations

from typing import Any

import orjson
from sqlmodel import Field, SQLModel

from .engine import SessionLocal


class Setting(SQLModel, table=True):
    __tablename__ = "settings"

    key: str = Field(primary_key=True)
    value: str = ""  # JSON-encoded


async def get_setting(key: str, default: Any = None) -> Any:
    async with SessionLocal() as db:
        row = await db.get(Setting, key)
        if row is None:
            return default
        try:
            return orjson.loads(row.value)
        except orjson.JSONDecodeError:
            return default


async def set_setting(key: str, value: Any) -> None:
    encoded = orjson.dumps(value).decode()
    async with SessionLocal() as db:
        row = await db.get(Setting, key)
        if row is None:
            db.add(Setting(key=key, value=encoded))
        else:
            row.value = encoded
            db.add(row)
        await db.commit()
