"""Deep Research runner.

Pipeline: plan search queries → web.search each → web.fetch top sources → synthesize a cited
report (streamed). Steps are persisted as they happen AND the synthesis report is checkpointed
incrementally, so a reconnecting tab can replay both the steps and the report **token-by-token**
(via reconnect_stream, which polls the DB). Gathered sources are checkpointed too, so an
interrupted run can be **resumed** straight from synthesis without re-searching the web. Orphaned
'running' runs are marked 'interrupted' at startup.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any

import orjson
from sqlmodel import select

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.providers.base import ChatMessage, ChatRequest
from gild.tools.base import ToolContext

from .models import ResearchRun, ResearchStep

settings = get_settings()
MAX_QUERIES = 3
SOURCES_PER_QUERY = 2
MAX_SOURCES = 6
FETCH_CHARS = 3000
_SAVE_EVERY = 24  # checkpoint the partial report every N synthesis tokens (for token-level reconnect)

# Run ids whose producer task is alive in this process. Lets reconnect_stream tell a run that's
# still in progress from one orphaned mid-session (producer died on client disconnect / crash).
_active: set[str] = set()

_SYNTH_SYS = (
    "You are a research assistant. Write a clear, well-structured report answering the question "
    "using ONLY the provided sources. Cite inline as [1], [2], etc. End with a '## Sources' list "
    "mapping each number to its title and URL."
)


async def _add_step(run_id: str, kind: str, title: str, detail: str = "") -> dict:
    async with SessionLocal() as db:
        db.add(ResearchStep(run_id=run_id, kind=kind, title=title, detail=detail))
        await db.commit()
    return {"type": "step", "kind": kind, "title": title, "detail": detail}


async def _save_partial(run_id: str, text: str) -> None:
    """Checkpoint the in-progress report so a reconnecting tab can stream it token-by-token."""
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if run:
            run.report = text
            run.updated_at = utcnow()
            db.add(run)
            await db.commit()


async def _mark_error(run_id: str) -> None:
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if run:
            run.status = "error"
            run.updated_at = utcnow()
            db.add(run)
            await db.commit()


async def _load_sources(run_id: str) -> list[dict]:
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        raw = run.sources_json if run else "[]"
    try:
        data = orjson.loads(raw or "[]")
    except orjson.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


async def _plan(provider: Any, query: str) -> list[str]:
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content="Return ONLY a JSON array of 2-3 focused web-search query strings."),
            ChatMessage(role="user", content=query),
        ],
    )
    acc: list[str] = []
    async for f in provider.chat_stream(req):
        if f.type == "token":
            acc.append(f.content)
    m = re.search(r"\[.*\]", "".join(acc), re.S)
    if m:
        try:
            arr = orjson.loads(m.group(0))
            qs = [str(x) for x in arr if isinstance(x, str)][:MAX_QUERIES]
            if qs:
                return qs
        except orjson.JSONDecodeError:
            pass
    return [query]


async def _gather(app: Any, run_id: str, query: str) -> AsyncIterator[dict]:
    """Plan → search → fetch; checkpoint the gathered sources on the run. Raises if none found."""
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    tools = app.state.tools
    websearch = tools.get("web.search")
    webfetch = tools.get("web.fetch")
    ctx = ToolContext(app=app)
    if provider is None:
        raise RuntimeError("no model provider")

    queries = await _plan(provider, query)
    yield await _add_step(run_id, "plan", f"Planned {len(queries)} searches", "; ".join(queries))

    sources: list[dict] = []
    for q in queries:
        yield await _add_step(run_id, "search", f"Searching: {q}")
        if websearch is None:
            continue
        sr = await websearch.handler(websearch.args_model(query=q, max_results=SOURCES_PER_QUERY + 1), ctx)
        if not sr.ok:
            yield await _add_step(run_id, "note", f"Search failed: {sr.error}")
            continue
        for r in (sr.output or [])[:SOURCES_PER_QUERY]:
            if len(sources) >= MAX_SOURCES:
                break
            url = r.get("url")
            title = r.get("title") or url
            if not url:
                continue
            yield await _add_step(run_id, "read", f"Reading: {title}", url)
            if webfetch is None:
                continue
            fr = await webfetch.handler(webfetch.args_model(url=url), ctx)
            if fr.ok and isinstance(fr.output, dict):
                sources.append({"title": title, "url": url, "text": (fr.output.get("text") or "")[:FETCH_CHARS]})

    if not sources:
        raise RuntimeError("No sources gathered — is network access enabled (not Local-only)?")

    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if run:
            run.sources_json = orjson.dumps(sources).decode()
            db.add(run)
            await db.commit()


async def _synthesize(app: Any, run_id: str, query: str, sources: list[dict]) -> AsyncIterator[dict]:
    """Stream a cited report from the checkpointed sources, persisting the partial report as it
    grows (so a reconnecting tab can replay the synthesis token-by-token)."""
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        raise RuntimeError("no model provider")

    yield await _add_step(run_id, "synthesize", f"Synthesizing from {len(sources)} sources")
    src_block = "\n\n".join(
        f"[{i + 1}] {s['title']} ({s['url']})\n{s['text']}" for i, s in enumerate(sources)
    )
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=_SYNTH_SYS),
            ChatMessage(role="user", content=f"QUESTION: {query}\n\nSOURCES:\n{src_block}"),
        ],
        options={"temperature": 0.3},
    )
    report: list[str] = []
    since_save = 0
    async for f in provider.chat_stream(req):
        if f.type == "token":
            report.append(f.content)
            since_save += 1
            yield {"type": "token", "content": f.content}
            if since_save >= _SAVE_EVERY:
                since_save = 0
                await _save_partial(run_id, "".join(report))

    report_text = "".join(report).strip()
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if run:
            run.report = report_text
            run.status = "done"
            run.updated_at = utcnow()
            db.add(run)
            await db.commit()
    yield {"type": "report", "content": report_text}
    yield {"type": "done", "status": "done"}


async def run_pipeline(app: Any, query: str) -> AsyncIterator[dict]:
    async with SessionLocal() as db:
        run = ResearchRun(query=query)
        db.add(run)
        await db.commit()
        await db.refresh(run)
        run_id = run.id
    _active.add(run_id)
    yield {"type": "run", "run_id": run_id}

    try:
        async for ev in _gather(app, run_id, query):
            yield ev
        sources = await _load_sources(run_id)
        async for ev in _synthesize(app, run_id, query, sources):
            yield ev
    except Exception as exc:  # noqa: BLE001
        await _mark_error(run_id)
        yield await _add_step(run_id, "error", f"Error: {exc}")
        yield {"type": "done", "status": "error"}
    finally:
        _active.discard(run_id)


async def resume_run(app: Any, run_id: str) -> AsyncIterator[dict]:
    """Resume an interrupted/errored run. If sources were checkpointed, skip straight to a fresh
    streamed synthesis; otherwise re-gather first. If the run is still live in this process, just
    tail it (token-by-token via reconnect)."""
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if not run:
            yield {"type": "error", "message": "run not found"}
            return
        query, status = run.query, run.status
    yield {"type": "run", "run_id": run_id}

    if status == "running" and run_id in _active:
        async for ev in reconnect_stream(run_id):
            yield ev
        return

    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        run.status = "running"
        run.report = ""  # re-synthesize cleanly from the checkpoint
        run.updated_at = utcnow()
        db.add(run)
        await db.commit()
    _active.add(run_id)

    try:
        sources = await _load_sources(run_id)
        if sources:
            yield await _add_step(run_id, "resume", f"Resuming from {len(sources)} checkpointed sources")
        else:
            async for ev in _gather(app, run_id, query):
                yield ev
            sources = await _load_sources(run_id)
        async for ev in _synthesize(app, run_id, query, sources):
            yield ev
    except Exception as exc:  # noqa: BLE001
        await _mark_error(run_id)
        yield await _add_step(run_id, "error", f"Error: {exc}")
        yield {"type": "done", "status": "error"}
    finally:
        _active.discard(run_id)


async def reconnect_stream(run_id: str) -> AsyncIterator[dict]:
    """Reconnect path: replay persisted steps, stream the report as it grows (token-level), then
    finish when the run leaves 'running'."""
    sent = 0
    report_sent = 0
    while True:
        async with SessionLocal() as db:
            run = await db.get(ResearchRun, run_id)
            if not run:
                yield {"type": "error", "message": "run not found"}
                return
            steps = (
                await db.exec(
                    select(ResearchStep).where(ResearchStep.run_id == run_id).order_by(ResearchStep.created_at)
                )
            ).all()
            report = run.report or ""
            status = run.status

        for s in steps[sent:]:
            yield {"type": "step", "kind": s.kind, "title": s.title, "detail": s.detail}
        sent = len(steps)

        # Stream any synthesis tokens checkpointed since the last poll.
        if len(report) > report_sent:
            yield {"type": "token", "content": report[report_sent:]}
            report_sent = len(report)

        if status != "running":
            if report:
                yield {"type": "report", "content": report}  # reconcile any final trim
            yield {"type": "done", "status": status}
            return
        if run_id not in _active:
            # Producer task died (client disconnect / crash) without finalizing → orphaned.
            async with SessionLocal() as db:
                orphan = await db.get(ResearchRun, run_id)
                if orphan and orphan.status == "running":
                    orphan.status = "interrupted"
                    db.add(orphan)
                    await db.commit()
            yield {"type": "done", "status": "interrupted"}
            return
        await asyncio.sleep(1.0)


async def list_runs() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(ResearchRun).order_by(ResearchRun.created_at.desc()))).all()
        return [{"id": r.id, "query": r.query, "status": r.status, "created_at": r.created_at} for r in rows]


async def get_run(run_id: str) -> dict | None:
    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if not run:
            return None
        steps = (
            await db.exec(
                select(ResearchStep).where(ResearchStep.run_id == run_id).order_by(ResearchStep.created_at)
            )
        ).all()
        return {"run": run.model_dump(), "steps": [s.model_dump() for s in steps]}


async def delete_run(run_id: str) -> None:
    async with SessionLocal() as db:
        for s in (await db.exec(select(ResearchStep).where(ResearchStep.run_id == run_id))).all():
            await db.delete(s)
        run = await db.get(ResearchRun, run_id)
        if run:
            await db.delete(run)
        await db.commit()


async def mark_orphans(app: Any = None) -> None:
    """At startup, any run still 'running' was orphaned by a crash/restart → mark interrupted."""
    async with SessionLocal() as db:
        rows = (await db.exec(select(ResearchRun).where(ResearchRun.status == "running"))).all()
        for r in rows:
            r.status = "interrupted"
            db.add(r)
        await db.commit()
