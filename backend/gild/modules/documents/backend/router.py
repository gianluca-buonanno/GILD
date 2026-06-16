"""Documents HTTP API, mounted at /api/m/documents."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


class CreateBody(BaseModel):
    title: str = "Untitled"
    kind: str = "markdown"
    content: str = ""


class UpdateBody(BaseModel):
    id: str
    content: str | None = None
    title: str | None = None


class IdBody(BaseModel):
    id: str


class RevertBody(BaseModel):
    id: str
    version_id: str


class SuggestBody(BaseModel):
    id: str
    instruction: str
    model: str | None = None


@router.get("/list")
async def list_() -> list[dict]:
    return await service.list_documents()


@router.post("/create")
async def create(body: CreateBody) -> dict:
    return await service.create_document(body.title, body.kind, body.content)


@router.get("/get/{doc_id}")
async def get(doc_id: str) -> dict:
    return await service.get_document(doc_id) or {}


@router.post("/update")
async def update(body: UpdateBody) -> dict:
    return await service.update_document(body.id, body.content, body.title) or {}


@router.post("/delete")
async def delete(body: IdBody) -> dict:
    await service.delete_document(body.id)
    return {"ok": True}


@router.get("/versions/{doc_id}")
async def versions(doc_id: str) -> list[dict]:
    return await service.list_versions(doc_id)


@router.post("/revert")
async def revert(body: RevertBody) -> dict:
    return await service.revert_document(body.id, body.version_id) or {}


@router.post("/suggest")
async def suggest(body: SuggestBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.suggest_stream(request.app, body.id, body.instruction, body.model):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
