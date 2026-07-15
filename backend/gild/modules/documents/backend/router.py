"""Documents workspace HTTP API, mounted at /api/m/documents.

Authored docs (CRUD + versions + AI suggest) plus imported sources (files/folders/uploads) plus
unified hybrid search and cited ask — all over one index.
"""

from __future__ import annotations

import mimetypes

import orjson
from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

# Only these render INLINE; everything else (html, svg, scripts, unknown) is forced to download, so a
# booby-trapped uploaded file can never execute in the app's own origin. nosniff + CSP sandbox are
# defense-in-depth on top of that.
_INLINE_OK = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif", "application/pdf"}

from gild.streaming.sse import SSE_HEADERS

from . import service

router = APIRouter()


def _sse(data: dict) -> bytes:
    return b"data: " + orjson.dumps(data) + b"\n\n"


class CreateBody(BaseModel):
    title: str = "Untitled"
    kind: str = "markdown"
    content: str = ""
    pinned: bool = False
    remind_at: str | None = None
    channel: str = "browser"


class UpdateBody(BaseModel):
    id: str
    content: str | None = None
    title: str | None = None
    pinned: bool | None = None
    remind_at: str | None = None
    channel: str | None = None
    reset_reminder: bool = False  # set with remind_at to (re)arm delivery


class MapBody(BaseModel):
    title: str = "Concept map"
    concepts: list[str] = []
    links: list[list[str]] = []


class IdBody(BaseModel):
    id: str


class RevertBody(BaseModel):
    id: str
    version_id: str


class SuggestBody(BaseModel):
    id: str
    instruction: str
    model: str | None = None
    use_knowledge: bool = False  # ground the revision on excerpts from the user's other documents


class PathBody(BaseModel):
    path: str


class AskBody(BaseModel):
    query: str


class TransformBody(BaseModel):
    id: str
    kind: str  # flashcards | actions | mindmap


# ── authored documents ────────────────────────────────────────────────────────
@router.get("/list")
async def list_() -> list[dict]:
    return await service.list_documents()


@router.post("/create")
async def create(body: CreateBody) -> dict:
    return await service.create_document(
        body.title, body.kind, body.content, body.pinned, body.remind_at, body.channel
    )


@router.get("/get/{doc_id}")
async def get(doc_id: str) -> dict:
    return await service.get_document(doc_id) or {}


@router.post("/update")
async def update(body: UpdateBody) -> dict:
    return (
        await service.update_document(
            body.id,
            content=body.content,
            title=body.title,
            pinned=body.pinned,
            remind_at=body.remind_at,
            channel=body.channel,
            reset_reminder=body.reset_reminder,
        )
        or {}
    )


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
        async for ev in service.suggest_stream(
            request.app, body.id, body.instruction, body.model, body.use_knowledge
        ):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/related/{doc_id}")
async def related(doc_id: str, k: int = 5) -> list[dict]:
    return await service.related(doc_id, k)


@router.get("/graph")
async def graph() -> dict:
    """Docs (with bodies) + imported sources, for the client-side [[wikilink]] knowledge graph."""
    return await service.graph_data()


@router.post("/maps/create")
async def maps_create(body: MapBody) -> dict:
    """Persist a mind-map as a standalone `map` document that participates in the vault graph."""
    return await service.create_concept_map(body.title, body.concepts, body.links)


@router.post("/summarize")
async def summarize(body: IdBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.summarize_stream(request.app, body.id):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/transform")
async def transform(body: TransformBody, request: Request) -> dict:
    return await service.transform(request.app, body.id, body.kind)


@router.get("/sources/{source_id}/text")
async def source_text(source_id: str) -> dict:
    """The extracted text of an imported source, for on-screen preview."""
    return {"text": await service.source_text(source_id)}


@router.get("/blob/{source_id}")
async def blob(source_id: str):
    info = await service.source_blob(source_id)
    if not info:
        return JSONResponse(status_code=404, content={"error": "no file for this source"})
    path, filename = info
    media = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    disposition = "inline" if media in _INLINE_OK else "attachment"
    return FileResponse(
        path,
        filename=filename,
        media_type=media,
        content_disposition_type=disposition,
        headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"},
    )


# ── imported sources (files / folders / uploads) ──────────────────────────────
@router.get("/sources")
async def sources() -> list[dict]:
    return await service.list_sources()


@router.post("/sources/add")
async def sources_add(body: PathBody, request: Request) -> dict:
    try:
        return await service.add_source_path(request.app, body.path)
    except FileNotFoundError as e:
        return {"error": str(e)}


@router.post("/sources/upload")
async def sources_upload(request: Request, files: list[UploadFile] = File(...)) -> list[dict]:
    return await service.add_uploaded_files(request.app, files)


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
