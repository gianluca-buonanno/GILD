"""Research token-level resume: partial-report checkpoint, token streaming on reconnect, and
resume-from-checkpoint synthesis."""

from __future__ import annotations

import types

import orjson

from gild.db.engine import SessionLocal
from gild.db.migrate import init_db
from gild.modules.research.backend import service
from gild.modules.research.backend.models import ResearchRun
from gild.streaming.schema import TokenFrame


async def _new_run(**kw) -> str:
    async with SessionLocal() as db:
        run = ResearchRun(query=kw.pop("query", "q"), **kw)
        db.add(run)
        await db.commit()
        await db.refresh(run)
        return run.id


async def test_save_partial_checkpoints_report():
    await init_db()
    rid = await _new_run(query="x", status="running")
    await service._save_partial(rid, "half a report")
    got = await service.get_run(rid)
    assert got and got["run"]["report"] == "half a report"
    await service.delete_run(rid)


async def test_reconnect_streams_partial_then_interrupts():
    """A 'running' run with no live producer: reconnect streams the checkpointed report as a
    token, then ends as interrupted (orphan handling)."""
    await init_db()
    rid = await _new_run(query="x", status="running", report="partial report so far")
    assert rid not in service._active  # no live producer

    frames = [f async for f in service.reconnect_stream(rid)]
    assert any(f["type"] == "token" and f["content"] == "partial report so far" for f in frames)
    assert frames[-1] == {"type": "done", "status": "interrupted"}

    got = await service.get_run(rid)
    assert got and got["run"]["status"] == "interrupted"
    await service.delete_run(rid)


async def test_resume_from_checkpoint_synthesizes():
    """An interrupted run with checkpointed sources resumes straight into a streamed synthesis."""
    await init_db()
    sources = [{"title": "X", "url": "http://x", "text": "local AI info"}]
    rid = await _new_run(query="is local AI good", status="interrupted", sources_json=orjson.dumps(sources).decode())

    class Prov:
        id = "ollama"

        async def chat_stream(self, req):
            for t in ["## Summary\n", "Local AI is great [1].\n", "## Sources\n[1] X (http://x)"]:
                yield TokenFrame(content=t)

    class Provs:
        def get(self, _):
            return Prov()

        def default(self):
            return Prov()

    app = types.SimpleNamespace(state=types.SimpleNamespace(providers=Provs(), tools=None))

    frames = [f async for f in service.resume_run(app, rid)]
    kinds = [f["type"] for f in frames]

    assert any(f["type"] == "step" and f.get("kind") == "resume" for f in frames)  # skipped re-gather
    assert "token" in kinds
    assert frames[-1] == {"type": "done", "status": "done"}

    got = await service.get_run(rid)
    assert got and got["run"]["status"] == "done"
    assert "Local AI is great" in got["run"]["report"]
    await service.delete_run(rid)
