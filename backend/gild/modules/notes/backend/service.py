"""Notes business logic + the reminder check the scheduler runs."""

from __future__ import annotations

from typing import Any

from sqlmodel import select

from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.notify import deliver

from .models import Note


async def list_notes() -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(Note).order_by(Note.pinned.desc(), Note.updated_at.desc()))
        ).all()
        return [r.model_dump() for r in rows]


async def create_note(
    title: str = "Untitled note",
    body: str = "",
    remind_at: str | None = None,
    channel: str = "browser",
    pinned: bool = False,
) -> dict:
    async with SessionLocal() as db:
        n = Note(title=title, body=body, remind_at=remind_at, channel=channel, pinned=pinned)
        db.add(n)
        await db.commit()
        await db.refresh(n)
        return n.model_dump()


async def update_note(note_id: str, **fields: Any) -> dict | None:
    async with SessionLocal() as db:
        n = await db.get(Note, note_id)
        if not n:
            return None
        for k, v in fields.items():
            if v is not None and hasattr(n, k):
                setattr(n, k, v)
        if "remind_at" in fields:  # changing the time re-arms the reminder
            n.reminded = False
        n.updated_at = utcnow()
        db.add(n)
        await db.commit()
        await db.refresh(n)
        return n.model_dump()


async def delete_note(note_id: str) -> None:
    async with SessionLocal() as db:
        n = await db.get(Note, note_id)
        if n:
            await db.delete(n)
            await db.commit()


async def check_reminders(app: Any) -> None:
    """Run periodically by the scheduler: fire any due, un-fired reminders."""
    now = utcnow()
    async with SessionLocal() as db:
        due = (
            await db.exec(
                select(Note).where(Note.remind_at != None).where(Note.reminded == False)  # noqa: E711,E712
            )
        ).all()
        for n in due:
            if n.remind_at and n.remind_at <= now:
                await deliver(app, f"⏰ {n.title}", n.body or "", n.channel, source="note")
                n.reminded = True
                db.add(n)
        await db.commit()
