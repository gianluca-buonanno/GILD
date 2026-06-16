"""Tasks logic: todo CRUD + scheduled-task CRUD, scheduling, and the run action.

Scheduled tasks run a plain model completion (no tools) so they're safe to run unattended
in the background — tool-using scheduled agents (which would need background approval) are a
future addition.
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
    acc: list[str] = []
    try:
        req = ChatRequest(
            model=settings.default_model, messages=[ChatMessage(role="user", content=task.prompt)]
        )
        async for f in provider.chat_stream(req):
            if f.type == "token":
                acc.append(f.content)
    except Exception as exc:  # noqa: BLE001
        acc = [f"(task failed: {exc})"]
    result = ("".join(acc).strip() or "(no output)")[:2000]
    async with SessionLocal() as db:
        t2 = await db.get(ScheduledTask, task_id)
        if t2:
            t2.last_run = utcnow()
            t2.last_result = result
            db.add(t2)
            await db.commit()
    await deliver(app, f"✅ {task.title}", result, task.channel, source="task")
    return result
