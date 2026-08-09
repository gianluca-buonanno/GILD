"""The agent run queue — server-owned runs that outlive the browser tab.

Submissions become persisted ``AgentRun`` rows processed serially by one worker (correct on
a single GPU — Ollama serializes same-model generation anyway). Every frame a run emits is
fanned out to live SSE subscribers AND coalesced into a replayable ``AgentEvent`` log, so
the panel can detach/re-attach freely and finished runs reopen from history. Completion
fires a notification through the existing notify pipeline.
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

import orjson
from sqlmodel import select

from gild.db.engine import SessionLocal
from gild.kernel.activity import activity
from gild.log import get_logger
from gild.notify import deliver
from gild.streaming.schema import ErrorFrame

from . import engine as eng
from .models import AgentEvent, AgentRun

log = get_logger("gild.agent.queue")

_TEXT_FLUSH_CHARS = 1500  # flush partial text this often so late attachers miss little


def _title_from(content: str) -> str:
    return re.sub(r"\s+", " ", content).strip()[:48] or "Agent run"


class RunHandle:
    """Live state for the currently-executing run."""

    def __init__(self, run_id: str) -> None:
        self.run_id = run_id
        self.steer: asyncio.Queue = asyncio.Queue()
        self.act = None  # Activity — set when execution starts
        self.subscribers: list[asyncio.Queue] = []
        self.seq = 0
        self.text_buf = ""  # tokens coalesced into one replayable text event
        self.text_agent: str | None = None
        self.replay: list[dict] = []  # already-persisted event dicts (with _seq)


class AgentQueue:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.wake = asyncio.Event()
        self.current: RunHandle | None = None
        self._worker: asyncio.Task | None = None
        # SSE clients that attached to a run BEFORE it started — adopted by its handle on start.
        self._pending_subs: dict[str, list[asyncio.Queue]] = {}

    # ── lifecycle ──────────────────────────────────────────────────────────────
    async def start(self) -> None:
        await self._recover_orphans()
        self._worker = asyncio.create_task(self._work_loop(), name="agent-queue-worker")

    async def _recover_orphans(self) -> None:
        """Runs left 'running' by a previous process crashed with it — mark interrupted."""
        async with SessionLocal() as db:
            rows = (await db.exec(select(AgentRun).where(AgentRun.status == "running"))).all()
            for r in rows:
                r.status = "interrupted"
                r.error = "GILD restarted while this run was in progress."
                db.add(r)
            if rows:
                await db.commit()
                log.info("agent queue: marked %d orphaned run(s) interrupted", len(rows))

    # ── public API ─────────────────────────────────────────────────────────────
    async def enqueue(
        self,
        prompt: str,
        model: str | None,
        options: dict | None,
        continue_from: str | None = None,
        task_id: str = "",
        title: str | None = None,
        approval: str = "",
    ) -> dict:
        """Queue a run. `task_id`/`approval` are set when a schedule fires: the execution becomes a
        normal run (same event log, replay, resume) that simply nobody is sitting in front of."""
        seed_note = ""
        if continue_from:
            async with SessionLocal() as db:
                prior = await db.get(AgentRun, continue_from)
                if prior and prior.answer:
                    seed_note = prior.id
        run = AgentRun(
            title=title or _title_from(prompt),
            prompt=prompt,
            model=model,
            options_json=orjson.dumps(options or {}).decode(),
            continue_from=seed_note or None,
            task_id=task_id,
            approval=approval,
        )
        async with SessionLocal() as db:
            db.add(run)
            await db.commit()
            await db.refresh(run)
        self.wake.set()
        return run.model_dump()

    async def list_runs(self, limit: int = 60) -> list[dict]:
        async with SessionLocal() as db:
            rows = (
                await db.exec(select(AgentRun).order_by(AgentRun.created_at.desc()).limit(limit))
            ).all()
        out = []
        for r in rows:
            d = r.model_dump()
            d["prompt"] = d["prompt"][:200]
            d["answer"] = (d.get("answer") or "")[:200]
            out.append(d)
        return out

    async def get_run(self, run_id: str) -> dict | None:
        async with SessionLocal() as db:
            run = await db.get(AgentRun, run_id)
            if run is None:
                return None
            events = (
                await db.exec(
                    select(AgentEvent).where(AgentEvent.run_id == run_id).order_by(AgentEvent.seq)
                )
            ).all()
        d = run.model_dump()
        d["events"] = [orjson.loads(e.frame) for e in events]
        return d

    async def steer(self, run_id: str, text: str) -> dict:
        text = text.strip()
        if not text:
            return {"ok": False, "detail": "empty steering message"}
        cur = self.current
        if cur and cur.run_id == run_id:
            cur.steer.put_nowait(text)
            await self._publish(cur, {"type": "progress", "status": f"↪ Update queued for the agent: {text[:120]}"})
            return {"ok": True, "mode": "live"}
        async with SessionLocal() as db:
            run = await db.get(AgentRun, run_id)
            if run is None:
                return {"ok": False, "detail": "run not found"}
            if run.status == "queued":
                run.prompt = f"{run.prompt}\n\nAdditional instructions: {text}"
                run.updated_at = _now()
                db.add(run)
                await db.commit()
                return {"ok": True, "mode": "amended"}
        return {"ok": False, "detail": f"run is not active (status={run.status})"}

    async def cancel(self, run_id: str) -> dict:
        cur = self.current
        if cur and cur.run_id == run_id:
            if cur.act is not None:
                activity.cancel(cur.act.id)
            eng.deny_pending(run_id)  # unblock THIS run's waiting approval so the loop can exit
            return {"ok": True, "mode": "cancelling"}
        async with SessionLocal() as db:
            run = await db.get(AgentRun, run_id)
            if run is None:
                return {"ok": False, "detail": "run not found"}
            if run.status == "queued":
                run.status = "cancelled"
                run.updated_at = _now()
                db.add(run)
                await db.commit()
                return {"ok": True, "mode": "dequeued"}
        return {"ok": False, "detail": "run is not active"}

    async def delete(self, run_id: str) -> dict:
        await self.cancel(run_id)
        # If it was executing, wait for the worker to actually release it before deleting rows
        # (the engine keeps persisting events until it exits — deleting under it breaks the FK).
        for _ in range(60):
            cur = self.current
            if cur is None or cur.run_id != run_id:
                break
            await asyncio.sleep(0.25)
        async with SessionLocal() as db:
            events = (await db.exec(select(AgentEvent).where(AgentEvent.run_id == run_id))).all()
            for e in events:
                await db.delete(e)
            run = await db.get(AgentRun, run_id)
            if run:
                await db.delete(run)
            await db.commit()
        return {"ok": True}

    async def subscribe(self, run_id: str) -> tuple[list[dict], asyncio.Queue | None]:
        """(replay events, live queue). Live queue is None for terminal runs."""
        cur = self.current
        if cur and cur.run_id == run_id:
            q: asyncio.Queue = asyncio.Queue()
            cur.subscribers.append(q)
            replay = list(cur.replay)
            if cur.text_buf:  # the in-progress text block a late attacher would miss
                replay.append({"type": "token", "content": cur.text_buf, "agent": cur.text_agent})
            return replay, q
        run = await self.get_run(run_id)
        if run is None:
            return [], None
        if run["status"] == "queued":
            # Not started yet — park the queue; _execute adopts it when the run begins.
            q = asyncio.Queue()
            self._pending_subs.setdefault(run_id, []).append(q)
            return run["events"], q
        return run["events"], None

    def unsubscribe(self, run_id: str, q: asyncio.Queue) -> None:
        """Detach an SSE client so the worker stops fanning frames into a dead queue."""
        cur = self.current
        if cur and cur.run_id == run_id:
            try:
                cur.subscribers.remove(q)
            except ValueError:
                pass
        subs = self._pending_subs.get(run_id)
        if subs:
            try:
                subs.remove(q)
            except ValueError:
                pass
            if not subs:
                self._pending_subs.pop(run_id, None)

    # ── worker ─────────────────────────────────────────────────────────────────
    async def _next_queued(self) -> AgentRun | None:
        async with SessionLocal() as db:
            rows = (
                await db.exec(
                    select(AgentRun).where(AgentRun.status == "queued").order_by(AgentRun.created_at)
                )
            ).all()
            return rows[0] if rows else None

    async def _work_loop(self) -> None:
        while True:
            # clear BEFORE checking, so an enqueue landing mid-check can't be lost
            self.wake.clear()
            run = await self._next_queued()
            if run is None:
                await self.wake.wait()
                continue
            try:
                await self._execute(run)
            except Exception as exc:  # noqa: BLE001 — the worker must survive anything
                log.exception("agent run %s crashed", run.id)
                await self._set_status(run.id, "error", error=str(exc))
                self.current = None

    async def _execute(self, run: AgentRun) -> None:
        handle = RunHandle(run.id)
        self.current = handle
        # adopt clients that attached while the run was still queued
        for q in self._pending_subs.pop(run.id, []):
            handle.subscribers.append(q)

        # Re-read the row: a steer-amendment or cancel may have landed since _next_queued.
        async with SessionLocal() as db:
            fresh = await db.get(AgentRun, run.id)
        if fresh is None or fresh.status == "cancelled":
            for q in handle.subscribers:
                q.put_nowait(None)
            self.current = None
            return
        run = fresh
        await self._set_status(run.id, "running")

        options = {}
        try:
            options = orjson.loads(run.options_json or "{}")
        except Exception:  # noqa: BLE001
            options = {}

        seed: list[dict] | None = None
        if run.continue_from:
            async with SessionLocal() as db:
                prior = await db.get(AgentRun, run.continue_from)
            if prior and prior.answer:
                seed = [
                    {"role": "user", "content": f"Earlier task: {prior.prompt[:1000]}"},
                    {"role": "assistant", "content": prior.answer[:3000]},
                ]

        act = activity.start("agent", run.prompt, run.model)
        handle.act = act
        params = eng.EngineParams(
            app=self.app,
            model=run.model or "",
            content=run.prompt,
            # A scheduled run has nobody to answer an approval prompt, so it carries its own policy
            # (auto_approve / auto_deny). Interactive runs keep prompting.
            approval=run.approval or "interactive",
            options=options,
            act=act,
            steer=handle.steer,
            seed_messages=seed,
            owner=run.id,
        )

        status, err = "done", None
        try:
            async for frame in eng.run_engine(params):
                if act.cancelled.is_set():
                    status = "cancelled"
                    break
                d = frame.model_dump(mode="json")
                if isinstance(frame, ErrorFrame):
                    status, err = "error", frame.message
                await self._publish(handle, d)
            else:
                if act.cancelled.is_set():
                    status = "cancelled"
        except Exception as exc:  # noqa: BLE001 — a crash is an ERROR, never a false "done"
            log.exception("agent run %s raised", run.id)
            status, err = "error", f"Run crashed: {exc}"
            try:
                await self._publish(handle, {"type": "error", "message": str(exc), "code": "internal"})
            except Exception:  # noqa: BLE001
                pass
        finally:
            activity.finish(act.id)
            await self._flush_text(handle)
            answer = params.out.get("answer", "")
            await self._set_status(run.id, status, error=err, answer=answer)
            await self._publish_raw(handle, {"type": "done", "session_id": run.id, "model": params.model})
            for q in handle.subscribers:
                q.put_nowait(None)  # stream sentinel
            self.current = None
            title = run.title or "Agent run"
            try:
                if status == "done":
                    await deliver(self.app, f"✅ Agent finished: {title}", (answer or "")[:500], source="agent")
                elif status == "error":
                    await deliver(self.app, f"⚠ Agent failed: {title}", (err or "")[:300], source="agent")
            except Exception:  # noqa: BLE001 — notifications are best-effort
                pass

    # ── event log + fan-out ────────────────────────────────────────────────────
    async def _publish(self, handle: RunHandle, d: dict) -> None:
        """Fan out live; coalesce tokens into text events; persist everything else."""
        for q in handle.subscribers:
            q.put_nowait(d)
        if d["type"] == "token":
            agent_tag = d.get("agent")
            if handle.text_buf and agent_tag != handle.text_agent:
                await self._flush_text(handle)
            handle.text_agent = agent_tag
            handle.text_buf += d.get("content") or ""
            if len(handle.text_buf) >= _TEXT_FLUSH_CHARS:
                await self._flush_text(handle, partial=True)
            return
        if d["type"] == "done":
            return  # emitted by the worker's finally with the run id
        await self._flush_text(handle)
        await self._persist(handle, d)

    async def _publish_raw(self, handle: RunHandle, d: dict) -> None:
        for q in handle.subscribers:
            q.put_nowait(d)
        await self._persist(handle, d)

    async def _flush_text(self, handle: RunHandle, partial: bool = False) -> None:
        if not handle.text_buf:
            return
        d = {"type": "token", "content": handle.text_buf, "agent": handle.text_agent}
        if partial:
            # merge partial flushes of the same block into one persisted event
            last = handle.replay[-1] if handle.replay else None
            if last and last.get("type") == "token" and last.get("_open") and last.get("agent") == d["agent"]:
                last["content"] += d["content"]
                handle.text_buf = ""
                await self._update_last_event(handle, last)
                return
            d["_open"] = True
        handle.text_buf = ""
        await self._persist(handle, d)

    async def _persist(self, handle: RunHandle, d: dict) -> None:
        # closing a block: seal any open text event
        if d.get("type") != "token":
            for ev in reversed(handle.replay):
                if ev.get("_open"):
                    ev.pop("_open", None)
                break
        handle.seq += 1
        d["_seq"] = handle.seq
        handle.replay.append(d)
        async with SessionLocal() as db:
            db.add(AgentEvent(run_id=handle.run_id, seq=handle.seq, frame=orjson.dumps(d).decode()))
            await db.commit()

    async def _update_last_event(self, handle: RunHandle, d: dict) -> None:
        async with SessionLocal() as db:
            rows = (
                await db.exec(
                    select(AgentEvent)
                    .where(AgentEvent.run_id == handle.run_id, AgentEvent.seq == d.get("_seq", -1))
                )
            ).all()
            if rows:
                rows[0].frame = orjson.dumps(d).decode()
                db.add(rows[0])
                await db.commit()

    async def _set_status(self, run_id: str, status: str, error: str | None = None, answer: str = "") -> None:
        async with SessionLocal() as db:
            run = await db.get(AgentRun, run_id)
            if run is None:
                return
            run.status = status
            run.updated_at = _now()
            if error is not None:
                run.error = error
            if answer:
                run.answer = answer
            db.add(run)
            await db.commit()


def _now() -> str:
    from gild.db.base import utcnow

    return utcnow()


async def setup_agent(app: Any) -> None:
    """Manifest setup hook — build the queue and start its worker."""
    q = AgentQueue(app)
    app.state.agent_queue = q
    await q.start()
