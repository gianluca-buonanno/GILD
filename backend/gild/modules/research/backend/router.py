"""Deep Research HTTP API, mounted at /api/m/research."""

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


class RunBody(BaseModel):
    query: str
    # Append this question to an existing research thread; omit for a fresh one.
    session_id: str | None = None


class IdBody(BaseModel):
    id: str


@router.post("/run")
async def run(body: RunBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.run_pipeline(request.app, body.query, body.session_id):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/stream/{run_id}")
async def stream(run_id: str) -> StreamingResponse:
    async def gen():
        async for ev in service.reconnect_stream(run_id):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/resume")
async def resume(body: IdBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.resume_run(request.app, body.id):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/list")
async def list_() -> list[dict]:
    """Research threads (one entry per session), newest first."""
    return await service.list_sessions()


@router.get("/runs")
async def runs() -> list[dict]:
    """Flat list of individual turns — kept for tooling that wants run-level granularity."""
    return await service.list_runs()


@router.get("/session/{session_id}")
async def session(session_id: str) -> dict:
    return await service.get_session(session_id)


@router.get("/get/{run_id}")
async def get(run_id: str) -> dict:
    return await service.get_run(run_id) or {}


@router.post("/delete")
async def delete(body: IdBody) -> dict:
    await service.delete_run(body.id)
    return {"ok": True}


@router.post("/session/delete")
async def session_delete(body: IdBody) -> dict:
    await service.delete_session(body.id)
    return {"ok": True}
