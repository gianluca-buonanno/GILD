"""Tasks HTTP API, mounted at /api/m/tasks."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from . import service

router = APIRouter()


# ── Todos ──
class TodoCreate(BaseModel):
    text: str


class TodoToggle(BaseModel):
    id: str
    done: bool


class IdBody(BaseModel):
    id: str


@router.get("/todos")
async def todos() -> list[dict]:
    return await service.list_todos()


@router.post("/todos/create")
async def todo_create(body: TodoCreate) -> dict:
    return await service.create_todo(body.text)


@router.post("/todos/toggle")
async def todo_toggle(body: TodoToggle) -> dict:
    await service.toggle_todo(body.id, body.done)
    return {"ok": True}


@router.post("/todos/delete")
async def todo_delete(body: IdBody) -> dict:
    await service.delete_todo(body.id)
    return {"ok": True}


# ── Scheduled tasks ──
class TaskCreate(BaseModel):
    title: str
    prompt: str
    trigger_kind: str = "interval"
    trigger_value: str = "3600"
    channel: str = "browser"
    mode: str = "chat"
    auto_approve: bool = False
    enabled: bool = True


class TaskUpdate(BaseModel):
    id: str
    title: str | None = None
    prompt: str | None = None
    trigger_kind: str | None = None
    trigger_value: str | None = None
    channel: str | None = None
    mode: str | None = None
    auto_approve: bool | None = None
    enabled: bool | None = None


@router.get("/tasks")
async def tasks() -> list[dict]:
    return await service.list_tasks()


@router.post("/tasks/create")
async def task_create(body: TaskCreate, request: Request) -> dict:
    return await service.create_task(request.app, **body.model_dump())


@router.post("/tasks/update")
async def task_update(body: TaskUpdate, request: Request) -> dict:
    fields = body.model_dump(exclude={"id"}, exclude_unset=True)
    return await service.update_task(request.app, body.id, **fields) or {}


@router.post("/tasks/delete")
async def task_delete(body: IdBody, request: Request) -> dict:
    await service.delete_task(request.app, body.id)
    return {"ok": True}


@router.post("/tasks/run")
async def task_run(body: IdBody, request: Request) -> dict:
    result = await service.run_task(request.app, body.id)
    return {"ok": True, "result": result}
