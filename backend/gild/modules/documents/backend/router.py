"""Documents workspace HTTP API, mounted at /api/m/documents.

Authored docs (CRUD + versions + AI suggest) plus imported sources (files/folders/uploads) plus
unified hybrid search and cited ask — all over one index.
"""

from __future__ import annotations

import orjson
from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


def _sse(data: dict) -> bytes:
    return b"data: " + orjson.dumps(data) + b"\n\n"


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


class PathBody(BaseModel):
    path: str


class AskBody(BaseModel):
    query: str


# ── authored documents ────────────────────────────────────────────────────────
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


# ── imported sources (files / folders / uploads) ──────────────────────────────
@router.get("/sources")
async def sources() -> list[dict]:
    return await service.list_sources()


@router.post("/sources/add")
async def sources_add(body: PathBody) -> dict:
    try:
        return await service.add_source_path(body.path)
    except FileNotFoundError as e:
        return {"error": str(e)}


@router.post("/sources/upload")
async def sources_upload(files: list[UploadFile] = File(...)) -> list[dict]:
    return await service.add_uploaded_files(files)


@router.post("/sources/delete")
async def sources_delete(body: IdBody) -> dict:
    await service.delete_source(body.id)
    return {"ok": True}


# ── unified retrieval ─────────────────────────────────────────────────────────
@router.get("/search")
async def search(q: str = "", k: int = 20) -> list[dict]:
    return await service.search(q, k)


@router.post("/ask")
async def ask(body: AskBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.ask(request.app, body.query):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
