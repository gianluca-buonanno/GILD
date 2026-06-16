"""Agent HTTP API, mounted at /api/m/agent."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


class StreamBody(BaseModel):
    content: str
    model: str | None = None


class ApproveBody(BaseModel):
    call_id: str
    approved: bool


@router.post("/stream")
async def stream(body: StreamBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.run_agent(request.app, body.model, body.content):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/approve")
async def approve(body: ApproveBody) -> dict:
    return {"ok": service.resolve_approval(body.call_id, body.approved)}
