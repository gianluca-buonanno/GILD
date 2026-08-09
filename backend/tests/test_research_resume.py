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


# ── threading: a follow-up continues the session instead of starting over ─────
class _Result:
    def __init__(self, output, ok=True, error=""):
        self.ok, self.output, self.error = ok, output, error


class _Tool:
    def __init__(self, handler):
        self.handler = handler

    @staticmethod
    def args_model(**kw):
        return types.SimpleNamespace(**kw)


class _ThreadProvider:
    """Answers the planner with a JSON array and synthesis with a report, recording both."""

    id = "ollama"

    def __init__(self) -> None:
        self.requests = []

    async def chat_stream(self, req):
        self.requests.append(req)
        if "JSON array" in req.messages[0].content:
            yield TokenFrame(content='["battery chemistry"]')
        else:
            yield TokenFrame(content="Report body [1].")


def _thread_app(prov):
    async def search(args, ctx):
        return _Result([{"url": f"http://src/{args.query.replace(' ', '-')}", "title": args.query}])

    async def fetch(args, ctx):
        return _Result({"text": f"contents of {args.url}"})

    registry = {"web.search": _Tool(search), "web.fetch": _Tool(fetch)}
    provs = types.SimpleNamespace(get=lambda _: prov, default=lambda: prov)
    return types.SimpleNamespace(
        state=types.SimpleNamespace(providers=provs, tools=types.SimpleNamespace(get=registry.get))
    )


async def test_followup_continues_the_same_session():
    await init_db()
    prov = _ThreadProvider()
    app = _thread_app(prov)

    first = [ev async for ev in service.run_pipeline(app, "how do EV batteries work")]
    start = next(ev for ev in first if ev["type"] == "run")
    sid = start["session_id"]
    assert start["turn"] == 0

    prov.requests.clear()
    second = [ev async for ev in service.run_pipeline(app, "what about its downsides?", sid)]
    follow = next(ev for ev in second if ev["type"] == "run")
    assert follow["session_id"] == sid, "a follow-up must stay in the same session"
    assert follow["turn"] == 1

    # Both the planner and the synthesizer saw the earlier turn.
    plan_req, synth_req = prov.requests[0], prov.requests[-1]
    assert "how do EV batteries work" in plan_req.messages[-1].content
    assert "EARLIER IN THIS THREAD" in synth_req.messages[-1].content
    assert "Report body" in synth_req.messages[-1].content

    # The first turn's source was carried forward rather than re-fetched.
    assert any(
        ev["type"] == "step" and "Carrying" in ev.get("title", "") for ev in second
    ), "expected earlier sources to be carried into the follow-up"

    thread = await service.get_session(sid)
    assert [t["query"] for t in thread["turns"]] == [
        "how do EV batteries work",
        "what about its downsides?",
    ]
    listing = [s for s in await service.list_sessions() if s["id"] == sid]
    assert listing and listing[0]["turns"] == 2 and listing[0]["title"] == "how do EV batteries work"

    await service.delete_session(sid)
    assert (await service.get_session(sid))["turns"] == []
