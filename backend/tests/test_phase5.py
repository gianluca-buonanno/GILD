"""Phase 5: note reminders fire, todo CRUD, research orphan recovery."""

from __future__ import annotations

import types

from gild.db.migrate import init_db


async def test_note_reminder_fires():
    await init_db()
    from gild import notify
    from gild.modules.notes.backend import service as notes

    n = await notes.create_note("Call mom", "", remind_at="2000-01-01T00:00:00+00:00", channel="browser")
    app = types.SimpleNamespace(state=types.SimpleNamespace())
    await notes.check_reminders(app)
    assert any("Call mom" in u["title"] for u in await notify.list_unread())
    await notify.mark_all_read()
    await notes.delete_note(n["id"])


async def test_todo_crud():
    await init_db()
    from gild.modules.tasks.backend import service as tasks

    t = await tasks.create_todo("buy milk")
    await tasks.toggle_todo(t["id"], True)
    assert any(x["id"] == t["id"] and x["done"] for x in await tasks.list_todos())
    await tasks.delete_todo(t["id"])


async def test_research_orphan_marked_interrupted():
    await init_db()
    from gild.db.engine import SessionLocal
    from gild.modules.research.backend import service as research
    from gild.modules.research.backend.models import ResearchRun

    async with SessionLocal() as db:
        r = ResearchRun(query="x", status="running")
        db.add(r)
        await db.commit()
        await db.refresh(r)
        rid = r.id

    await research.mark_orphans()
    got = await research.get_run(rid)
    assert got and got["run"]["status"] == "interrupted"
    await research.delete_run(rid)


async def test_research_reconnect_terminates_on_orphan():
    """A 'running' run with no live producer must not poll forever — reconnect ends it."""
    await init_db()
    from gild.db.engine import SessionLocal
    from gild.modules.research.backend import service as research
    from gild.modules.research.backend.models import ResearchRun

    async with SessionLocal() as db:
        r = ResearchRun(query="orphan", status="running")
        db.add(r)
        await db.commit()
        await db.refresh(r)
        rid = r.id

    # No producer is registered in _active for this id, so reconnect_stream must terminate.
    frames = [f async for f in research.reconnect_stream(rid)]
    assert frames[-1] == {"type": "done", "status": "interrupted"}

    got = await research.get_run(rid)
    assert got and got["run"]["status"] == "interrupted"
    await research.delete_run(rid)
