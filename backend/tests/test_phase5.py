"""Phase 5: note reminders fire, todo CRUD, research orphan recovery."""

from __future__ import annotations

import types

from gild.db.migrate import init_db


async def test_document_reminder_fires():
    """Reminders were folded from Notes into the unified documents workspace."""
    await init_db()
    from gild import notify
    from gild.modules.documents.backend import service as documents

    d = await documents.create_document(
        "Call mom", "markdown", "", remind_at="2000-01-01T00:00:00+00:00"
    )
    app = types.SimpleNamespace(state=types.SimpleNamespace())
    await documents.check_reminders(app)
    assert any("Call mom" in u["title"] for u in await notify.list_unread())
    await notify.mark_all_read()
    await documents.delete_document(d["id"])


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
