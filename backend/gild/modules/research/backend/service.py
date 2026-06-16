"""Deep Research runner.

Pipeline: plan search queries → web.search each → web.fetch top sources → synthesize a cited
report (streamed). Steps are persisted as they happen, so a reconnecting tab can replay them
(via reconnect_stream, which polls the DB). Orphaned 'running' runs are marked 'interrupted' at
startup; gathered sources are checkpointed so a future resume can skip straight to synthesis.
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


async def run_pipeline(app: Any, query: str) -> AsyncIterator[dict]:
    async with SessionLocal() as db:
        run = ResearchRun(query=query)
        db.add(run)
        await db.commit()
        await db.refresh(run)
        run_id = run.id
    _active.add(run_id)
    yield {"type": "run", "run_id": run_id}

    provider = app.state.providers.get("ollama") or app.state.providers.default()
    tools = app.state.tools
    websearch = tools.get("web.search")
    webfetch = tools.get("web.fetch")
    ctx = ToolContext(app=app)

    try:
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
            run.sources_json = orjson.dumps(sources).decode()
            db.add(run)
            await db.commit()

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
        async for f in provider.chat_stream(req):
            if f.type == "token":
                report.append(f.content)
                yield {"type": "token", "content": f.content}
        report_text = "".join(report).strip()

        async with SessionLocal() as db:
            run = await db.get(ResearchRun, run_id)
            run.report = report_text
            run.status = "done"
            run.updated_at = utcnow()
            db.add(run)
            await db.commit()
        yield {"type": "report", "content": report_text}
        yield {"type": "done", "status": "done"}
    except Exception as exc:  # noqa: BLE001
        async with SessionLocal() as db:
            run = await db.get(ResearchRun, run_id)
            if run:
                run.status = "error"
                db.add(run)
                await db.commit()
        yield await _add_step(run_id, "error", f"Error: {exc}")
        yield {"type": "done", "status": "error"}
    finally:
        _active.discard(run_id)


async def reconnect_stream(run_id: str) -> AsyncIterator[dict]:
    """Reconnect path: replay persisted steps, then tail the DB until the run finishes."""
    sent = 0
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
        for s in steps[sent:]:
            yield {"type": "step", "kind": s.kind, "title": s.title, "detail": s.detail}
        sent = len(steps)
        if run.status != "running":
            if run.report:
                yield {"type": "report", "content": run.report}
            yield {"type": "done", "status": run.status}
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
        await asyncio.sleep(1.5)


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
