"""Chat HTTP API, mounted at /api/m/chat."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


class StreamBody(BaseModel):
    content: str
    session_id: str | None = None
    model: str | None = None
    options: dict = {}  # provider passthrough, e.g. num_gpu / num_ctx for hybrid serving


class CreateSessionBody(BaseModel):
    title: str = "New chat"
    model: str | None = None


@router.post("/stream")
async def chat_stream(body: StreamBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.run_chat_stream(
            request.app, body.session_id, body.model, body.content, body.options
        ):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/sessions")
async def sessions() -> list[dict]:
    return await service.list_sessions()


@router.post("/sessions")
async def create(body: CreateSessionBody) -> dict:
    return await service.create_session(body.title, body.model)


@router.get("/sessions/{session_id}/messages")
async def messages(session_id: str) -> list[dict]:
    return await service.get_messages(session_id)


@router.delete("/sessions/{session_id}")
async def delete(session_id: str) -> dict:
    await service.delete_session(session_id)
    return {"ok": True}
