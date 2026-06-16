"""Compare HTTP API, mounted at /api/m/compare."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


class CompareBody(BaseModel):
    prompt: str
    model: str
    system: str | None = None


@router.post("/stream")
async def stream(body: CompareBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.run_compare_stream(request.app, body.model, body.prompt, body.system):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
