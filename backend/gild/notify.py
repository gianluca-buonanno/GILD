"""Notifications: persisted entries the UI polls (browser/in-app), plus an optional ntfy push.

Channels are comma-friendly strings, e.g. "browser" or "browser,ntfy". The ntfy push goes
through the shared guarded http client, so the offline kill-switch blocks it in Local-only mode.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import select

from .config import get_settings
from .db.base import IDModel
from .db.engine import SessionLocal


class Notification(IDModel, table=True):
    __tablename__ = "notifications"

    title: str
    body: str = ""
    channel: str = "browser"
    source: str = ""  # e.g. "note", "task"
    read: bool = False


async def deliver(app: Any, title: str, body: str = "", channel: str = "browser", source: str = "") -> None:
    async with SessionLocal() as db:
        db.add(Notification(title=title, body=body, channel=channel, source=source))
        await db.commit()
    if "ntfy" in (channel or ""):
        s = get_settings()
        if s.ntfy_topic:
            try:
                await app.state.http.post(
                    f"{s.ntfy_server.rstrip('/')}/{s.ntfy_topic}",
                    content=body.encode("utf-8"),
                    headers={"Title": title[:200]},
                )
            except Exception:
                pass  # best-effort; offline mode blocks non-loopback by design


async def list_unread() -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(Notification).where(Notification.read == False).order_by(Notification.created_at)  # noqa: E712
            )
        ).all()
        return [r.model_dump() for r in rows]


async def mark_read(ids: list[str]) -> None:
    async with SessionLocal() as db:
        for i in ids:
            n = await db.get(Notification, i)
            if n:
                n.read = True
                db.add(n)
        await db.commit()


async def mark_all_read() -> None:
    async with SessionLocal() as db:
        rows = (await db.exec(select(Notification).where(Notification.read == False))).all()  # noqa: E712
        for n in rows:
            n.read = True
            db.add(n)
        await db.commit()
