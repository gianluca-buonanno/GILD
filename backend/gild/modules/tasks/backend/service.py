"""Tasks logic: todo CRUD + scheduled-task CRUD, scheduling, and the run action.

A scheduled task runs either a plain model completion (mode='chat') or the tool-using agent
(mode='agent'). Unattended agent runs use a non-interactive approval policy: read-only tools
run, but dangerous tools (fs.write, shell, MCP) are auto-DENIED unless the task is explicitly
marked auto_approve.
"""

from __future__ import annotations

from typing import Any

from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlmodel import select

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.notify import deliver
from gild.providers.base import ChatMessage, ChatRequest

from .models import ScheduledTask, Todo

settings = get_settings()


# ── Todos ─────────────────────────────────────────────────────────────────
async def list_todos() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(Todo).order_by(Todo.done, Todo.created_at.desc()))).all()
        return [r.model_dump() for r in rows]


async def create_todo(text: str) -> dict:
    async with SessionLocal() as db:
        t = Todo(text=text)
        db.add(t)
        await db.commit()
        await db.refresh(t)
        return t.model_dump()


async def toggle_todo(todo_id: str, done: bool) -> None:
    async with SessionLocal() as db:
        t = await db.get(Todo, todo_id)
        if t:
            t.done = done
            db.add(t)
            await db.commit()


async def delete_todo(todo_id: str) -> None:
    async with SessionLocal() as db:
        t = await db.get(Todo, todo_id)
        if t:
            await db.delete(t)
            await db.commit()


# ── Scheduled tasks ─────────────────────────────────────────────────────────
def _trigger(task: ScheduledTask):
    if task.trigger_kind == "cron":
        return CronTrigger.from_crontab(task.trigger_value)
    return IntervalTrigger(seconds=max(5, int(task.trigger_value)))


def _schedule(app: Any, task: ScheduledTask) -> None:
    if not task.enabled:
        return
    try:
        app.state.scheduler.add_job(
            run_task, _trigger(task), args=[app, task.id], id=f"task.{task.id}", replace_existing=True
        )
    except Exception:
        pass


def _unschedule(app: Any, task_id: str) -> None:
    try:
        app.state.scheduler.remove_job(f"task.{task_id}")
    except Exception:
        pass


async def setup_tasks(app: Any) -> None:
    async with SessionLocal() as db:
        tasks = (await db.exec(select(ScheduledTask).where(ScheduledTask.enabled == True))).all()  # noqa: E712
    for t in tasks:
        _schedule(app, t)


async def list_tasks() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(ScheduledTask).order_by(ScheduledTask.created_at.desc()))).all()
        return [r.model_dump() for r in rows]


async def create_task(app: Any, **fields: Any) -> dict:
    async with SessionLocal() as db:
        t = ScheduledTask(**fields)
        db.add(t)
        await db.commit()
        await db.refresh(t)
        data = t.model_dump()
        _schedule(app, t)
        return data


async def update_task(app: Any, task_id: str, **fields: Any) -> dict | None:
    async with SessionLocal() as db:
        t = await db.get(ScheduledTask, task_id)
        if not t:
            return None
        for k, v in fields.items():
            if v is not None and hasattr(t, k):
                setattr(t, k, v)
        t.updated_at = utcnow()
        db.add(t)
        await db.commit()
        await db.refresh(t)
        data = t.model_dump()
        snapshot = t
    _unschedule(app, task_id)
    _schedule(app, snapshot)
    return data


async def delete_task(app: Any, task_id: str) -> None:
    _unschedule(app, task_id)
    async with SessionLocal() as db:
        t = await db.get(ScheduledTask, task_id)
        if t:
            await db.delete(t)
            await db.commit()


async def run_task(app: Any, task_id: str) -> str:
    async with SessionLocal() as db:
        task = await db.get(ScheduledTask, task_id)
    if not task:
        return ""
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        return ""
    try:
        if task.mode == "agent":
            result = await _run_agent_task(app, task)
        else:
            req = ChatRequest(
                model=settings.default_model, messages=[ChatMessage(role="user", content=task.prompt)]
            )
            acc: list[str] = []
            async for f in provider.chat_stream(req):
                if f.type == "token":
                    acc.append(f.content)
            result = "".join(acc).strip() or "(no output)"
    except Exception as exc:  # noqa: BLE001
        result = f"(task failed: {exc})"
    result = result[:2000]
    async with SessionLocal() as db:
        t2 = await db.get(ScheduledTask, task_id)
        if t2:
            t2.last_run = utcnow()
            t2.last_result = result
            db.add(t2)
            await db.commit()
    await deliver(app, f"✅ {task.title}", result, task.channel, source="task")
    return result


async def _run_agent_task(app: Any, task: ScheduledTask) -> str:
    """Run the tool-using agent unattended. Dangerous tools are auto-denied unless the task is
    explicitly marked auto_approve; read-only tools always run."""
    from gild.modules.agent.backend.service import run_agent

    policy = "auto_approve" if task.auto_approve else "auto_deny"
    parts: list[str] = []
    tools_used: list[str] = []
    async for f in run_agent(app, None, task.prompt, approval=policy):
        if f.type == "token":
            parts.append(f.content)
        elif f.type == "tool_call":
            tools_used.append(f.name)
        elif f.type == "error":
            parts.append(f"[error] {f.message}")
    body = "".join(parts).strip() or "(no output)"
    return f"🛠 {', '.join(tools_used)}\n\n{body}" if tools_used else body
