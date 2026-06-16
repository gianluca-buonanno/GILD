"""Notes HTTP API, mounted at /api/m/notes."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from . import service

router = APIRouter()


class CreateBody(BaseModel):
    title: str = "Untitled note"
    body: str = ""
    remind_at: str | None = None
    channel: str = "browser"
    pinned: bool = False


class UpdateBody(BaseModel):
    id: str
    title: str | None = None
    body: str | None = None
    remind_at: str | None = None
    channel: str | None = None
    pinned: bool | None = None


class IdBody(BaseModel):
    id: str


@router.get("/list")
async def list_() -> list[dict]:
    return await service.list_notes()


@router.post("/create")
async def create(body: CreateBody) -> dict:
    return await service.create_note(body.title, body.body, body.remind_at, body.channel, body.pinned)


@router.post("/update")
async def update(body: UpdateBody) -> dict:
    fields = body.model_dump(exclude={"id"}, exclude_unset=True)
    return await service.update_note(body.id, **fields) or {}


@router.post("/delete")
async def delete(body: IdBody) -> dict:
    await service.delete_note(body.id)
    return {"ok": True}
