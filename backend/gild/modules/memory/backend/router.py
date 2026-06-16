"""Memory HTTP API, mounted at /api/m/memory."""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from . import service

router = APIRouter()


class WriteBody(BaseModel):
    text: str
    kind: str = "fact"
    source: str | None = "manual"
    session_id: str | None = None
    pinned: bool = False


class DeleteBody(BaseModel):
    id: str


class ImportBody(BaseModel):
    items: list[dict]


class DistillBody(BaseModel):
    session_id: str


@router.post("/write")
async def write(body: WriteBody) -> dict:
    return await service.write_memory(body.text, body.kind, body.source, body.session_id, body.pinned)


@router.get("/recall")
async def recall(q: str, k: int = 6) -> list[dict]:
    return await service.recall(q, k)


@router.get("/list")
async def list_(limit: int = 200) -> list[dict]:
    return await service.list_memories(limit)


@router.get("/stats")
async def stats() -> dict:
    return await service.stats()


@router.post("/delete")
async def delete(body: DeleteBody) -> dict:
    await service.delete_memory(body.id)
    return {"ok": True}


@router.get("/export")
async def export() -> list[dict]:
    return await service.export_memories()


@router.post("/import")
async def import_(body: ImportBody) -> dict:
    return {"count": await service.import_memories(body.items)}


@router.post("/distill")
async def distill(body: DistillBody, request: Request) -> list[dict]:
    return await service.distill_session(request.app, body.session_id)
