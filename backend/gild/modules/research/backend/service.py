"""Deep Research runner.

Pipeline: plan search queries → web.search each → web.fetch top sources → synthesize a cited
report (streamed). Steps are persisted as they happen AND the synthesis report is checkpointed
incrementally, so a reconnecting tab can replay both the steps and the report **token-by-token**
(via reconnect_stream, which polls the DB). Gathered sources are checkpointed too, so an
interrupted run can be **resumed** straight from synthesis without re-searching the web. Orphaned
'running' runs are marked 'interrupted' at startup.

Research is **threaded**: each question is one run, and runs sharing a ``session_id`` form a
conversation. A follow-up sees the earlier questions and reports (so "what about its downsides?"
resolves), inherits the sources already fetched, and never re-fetches a URL the session has read.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any

import orjson
from sqlmodel import select

from gild.config import get_settings
from gild.db.base import new_ulid, utcnow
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

# Threading limits: how much of the session's past a follow-up turn carries forward.
PRIOR_TURNS = 4  # earlier turns fed into planning + synthesis
PRIOR_REPORT_CHARS = 1400  # per-turn slice of an earlier report (keeps the prompt bounded)
MAX_CARRIED_SOURCES = 6  # sources inherited from earlier turns, on top of this turn's MAX_SOURCES

# Run ids whose producer task is alive in this process. Lets reconnect_stream tell a run that's
# still in progress from one orphaned mid-session (producer died on client disconnect / crash).
_active: set[str] = set()

_SYNTH_SYS = (
    "You are a research assistant. Write a clear, well-structured report answering the question "
    "using ONLY the provided sources. Cite inline as [1], [2], etc. End with a '## Sources' list "
    "mapping each number to its title and URL."
)
_SYNTH_SYS_THREADED = _SYNTH_SYS + (
    " This is a follow-up in an ongoing research thread. Earlier questions and findings are given "
    "for context: build on them, do not repeat them at length, and answer only the NEW question."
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


async def _prior_turns(session_id: str, before: int) -> list[dict]:
    """The earlier completed turns of a session, oldest first, capped at PRIOR_TURNS."""
    if not session_id:
        return []
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(ResearchRun)
                .where(ResearchRun.session_id == session_id)
                .order_by(ResearchRun.turn)
            )
        ).all()
    out = [
        {"query": r.query, "report": r.report or "", "sources_json": r.sources_json}
        for r in rows
        if r.turn < before and (r.report or "").strip()
    ]
    return out[-PRIOR_TURNS:]


def _prior_block(prior: list[dict]) -> str:
    """Earlier questions + trimmed findings, as a context block for planning/synthesis."""
    parts: list[str] = []
    for i, t in enumerate(prior, 1):
        report = (t["report"] or "").strip()
        if len(report) > PRIOR_REPORT_CHARS:
            report = report[:PRIOR_REPORT_CHARS].rstrip() + "\n…(trimmed)"
        parts.append(f"### Earlier question {i}\n{t['query']}\n\n### What was found\n{report}")
    return "\n\n".join(parts)


def _carried_sources(prior: list[dict]) -> list[dict]:
    """Sources already fetched earlier in the session, deduped by URL, newest turns first."""
    out: list[dict] = []
    seen: set[str] = set()
    for t in reversed(prior):
        try:
            data = orjson.loads(t.get("sources_json") or "[]")
        except orjson.JSONDecodeError:
            continue
        for s in data if isinstance(data, list) else []:
            url = (s or {}).get("url")
            if not url or url in seen:
                continue
            seen.add(url)
            out.append(s)
            if len(out) >= MAX_CARRIED_SOURCES:
                return out
    return out


async def _plan(provider: Any, query: str, prior: list[dict] | None = None) -> list[str]:
    sys = "Return ONLY a JSON array of 2-3 focused web-search query strings."
    user = query
    if prior:
        # A follow-up is usually elliptical ("what about its downsides?") — the planner needs the
        # thread to turn it into queries that stand on their own in a search box.
        sys += (
            " The question is a follow-up in a research thread, so it may refer back to earlier "
            "findings. Resolve every pronoun and implicit reference into a self-contained query."
        )
        user = f"{_prior_block(prior)}\n\n### New question\n{query}"
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=sys),
            ChatMessage(role="user", content=user),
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


async def _gather(
    app: Any, run_id: str, query: str, prior: list[dict] | None = None
) -> AsyncIterator[dict]:
    """Plan → search → fetch; checkpoint the gathered sources on the run. Raises if none found.

    On a follow-up turn the session's earlier sources are carried forward and their URLs are
    skipped, so the thread accumulates reading instead of re-fetching the same pages.
    """
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    tools = app.state.tools
    websearch = tools.get("web.search")
    webfetch = tools.get("web.fetch")
    ctx = ToolContext(app=app)
    if provider is None:
        raise RuntimeError("no model provider")

    carried = _carried_sources(prior or [])
    if carried:
        yield await _add_step(
            run_id, "note", f"Carrying {len(carried)} sources from earlier in this thread"
        )
    seen_urls = {s.get("url") for s in carried}

    queries = await _plan(provider, query, prior)
    yield await _add_step(run_id, "plan", f"Planned {len(queries)} searches", "; ".join(queries))

    fresh: list[dict] = []
    for q in queries:
        yield await _add_step(run_id, "search", f"Searching: {q}")
        if websearch is None:
            continue
        sr = await websearch.handler(websearch.args_model(query=q, max_results=SOURCES_PER_QUERY + 1), ctx)
        if not sr.ok:
            yield await _add_step(run_id, "note", f"Search failed: {sr.error}")
            continue
        for r in (sr.output or [])[:SOURCES_PER_QUERY]:
            if len(fresh) >= MAX_SOURCES:
                break
            url = r.get("url")
            title = r.get("title") or url
            if not url or url in seen_urls:
                continue
            seen_urls.add(url)
            yield await _add_step(run_id, "read", f"Reading: {title}", url)
            if webfetch is None:
                continue
            fr = await webfetch.handler(webfetch.args_model(url=url), ctx)
            if fr.ok and isinstance(fr.output, dict):
                fresh.append({"title": title, "url": url, "text": (fr.output.get("text") or "")[:FETCH_CHARS]})

    # Carried sources come first so citation numbers stay stable as the thread grows.
    sources = [*carried, *fresh]
    if not sources:
        raise RuntimeError("No sources gathered — is network access enabled (not Local-only)?")

    async with SessionLocal() as db:
        run = await db.get(ResearchRun, run_id)
        if run:
            run.sources_json = orjson.dumps(sources).decode()
            db.add(run)
            await db.commit()


async def _synthesize(
    app: Any, run_id: str, query: str, sources: list[dict], prior: list[dict] | None = None
) -> AsyncIterator[dict]:
    """Stream a cited report from the checkpointed sources, persisting the partial report as it
    grows (so a reconnecting tab can replay the synthesis token-by-token)."""
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        raise RuntimeError("no model provider")

    yield await _add_step(run_id, "synthesize", f"Synthesizing from {len(sources)} sources")
    src_block = "\n\n".join(
        f"[{i + 1}] {s['title']} ({s['url']})\n{s['text']}" for i, s in enumerate(sources)
    )
    user = f"QUESTION: {query}\n\nSOURCES:\n{src_block}"
    if prior:
        user = f"EARLIER IN THIS THREAD:\n{_prior_block(prior)}\n\n{user}"
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=_SYNTH_SYS_THREADED if prior else _SYNTH_SYS),
            ChatMessage(role="user", content=user),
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


async def run_pipeline(app: Any, query: str, session_id: str | None = None) -> AsyncIterator[dict]:
    """Run one research turn. Pass ``session_id`` to append to an existing thread; omit it to
    open a new one (the id is reported back on the ``run`` event so the client can thread)."""
    sid = (session_id or "").strip() or new_ulid()
    async with SessionLocal() as db:
        prev = (
            await db.exec(select(ResearchRun).where(ResearchRun.session_id == sid))
        ).all()
        turn = max((r.turn for r in prev), default=-1) + 1
        run = ResearchRun(query=query, session_id=sid, turn=turn)
        db.add(run)
        await db.commit()
        await db.refresh(run)
        run_id = run.id
    _active.add(run_id)
    prior = await _prior_turns(sid, before=turn)
    yield {"type": "run", "run_id": run_id, "session_id": sid, "turn": turn}

    try:
        async for ev in _gather(app, run_id, query, prior):
            yield ev
        sources = await _load_sources(run_id)
        async for ev in _synthesize(app, run_id, query, sources, prior):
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
        query, status, turn = run.query, run.status, run.turn
        raw_sid = run.session_id  # "" for legacy pre-threading rows
    prior = await _prior_turns(raw_sid, before=turn)
    yield {"type": "run", "run_id": run_id, "session_id": raw_sid or run_id, "turn": turn}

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
            async for ev in _gather(app, run_id, query, prior):
                yield ev
            sources = await _load_sources(run_id)
        async for ev in _synthesize(app, run_id, query, sources, prior):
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


async def list_sessions() -> list[dict]:
    """Research threads, newest first — what the Runs history shows. A session is titled by its
    first question; ``last_run_id``/``status`` describe its most recent turn so an interrupted
    thread can still be resumed straight from the list."""
    async with SessionLocal() as db:
        rows = (await db.exec(select(ResearchRun).order_by(ResearchRun.created_at))).all()
    grouped: dict[str, list[ResearchRun]] = {}
    for r in rows:
        grouped.setdefault(r.session_id or r.id, []).append(r)
    out: list[dict] = []
    for sid, turns in grouped.items():
        turns.sort(key=lambda r: (r.turn, r.created_at))
        first, last = turns[0], turns[-1]
        out.append(
            {
                "id": sid,
                "title": first.query,
                "turns": len(turns),
                "status": last.status,
                "last_run_id": last.id,
                "last_query": last.query,
                "created_at": first.created_at,
                "updated_at": last.updated_at,
            }
        )
    out.sort(key=lambda s: s["created_at"], reverse=True)
    return out


async def get_session(session_id: str) -> dict:
    """A whole thread: every turn with its steps and report, oldest first."""
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(ResearchRun).where(
                    (ResearchRun.session_id == session_id) | (ResearchRun.id == session_id)
                )
            )
        ).all()
        # A legacy row matched by id must not also drag in a same-id session it doesn't belong to.
        runs = [r for r in rows if (r.session_id or r.id) == session_id]
        runs.sort(key=lambda r: (r.turn, r.created_at))
        turns: list[dict] = []
        for r in runs:
            steps = (
                await db.exec(
                    select(ResearchStep).where(ResearchStep.run_id == r.id).order_by(ResearchStep.created_at)
                )
            ).all()
            turns.append(
                {
                    "run_id": r.id,
                    "query": r.query,
                    "status": r.status,
                    "report": r.report,
                    "steps": [{"kind": s.kind, "title": s.title, "detail": s.detail} for s in steps],
                }
            )
    return {"session_id": session_id, "turns": turns}


async def delete_session(session_id: str) -> None:
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(ResearchRun).where(
                    (ResearchRun.session_id == session_id) | (ResearchRun.id == session_id)
                )
            )
        ).all()
        runs = [r for r in rows if (r.session_id or r.id) == session_id]
        # Steps first, flushed as a batch — deleting a parent run while its steps are still
        # pending trips the foreign key on autoflush.
        for r in runs:
            for s in (await db.exec(select(ResearchStep).where(ResearchStep.run_id == r.id))).all():
                await db.delete(s)
        await db.flush()
        for r in runs:
            await db.delete(r)
        await db.commit()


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
