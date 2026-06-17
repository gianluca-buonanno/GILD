"""Library HTTP API, mounted at /api/m/library."""

from __future__ import annotations

import orjson
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS

from . import service

router = APIRouter()


def _sse(data: dict) -> bytes:
    return b"data: " + orjson.dumps(data) + b"\n\n"


class PathBody(BaseModel):
    path: str


class IdBody(BaseModel):
    id: str


class AskBody(BaseModel):
    query: str


@router.post("/add")
async def add(body: PathBody) -> StreamingResponse:
    async def gen():
        async for ev in service.add_source(body.path):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/sources")
async def sources() -> list[dict]:
    return await service.list_sources()


@router.post("/delete")
async def delete(body: IdBody) -> dict:
    await service.delete_source(body.id)
    return {"ok": True}


@router.post("/ask")
async def ask(body: AskBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.ask(request.app, body.query):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
