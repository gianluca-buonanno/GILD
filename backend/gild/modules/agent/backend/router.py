"""Agent HTTP API, mounted at /api/m/agent.

Runs are server-owned (see queue.py): create/list/open/steer/cancel/delete them here, and
attach to a run's live event stream via GET /runs/{id}/stream (replays the persisted log,
then streams live frames — so the panel can detach and re-attach freely).
"""

from __future__ import annotations

import asyncio

import orjson
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import HEARTBEAT, SSE_HEADERS, encode

from . import service


def _sse(d: dict) -> bytes:
    d = {k: v for k, v in d.items() if not k.startswith("_")}
    return b"data: " + orjson.dumps(d) + b"\n\n"


router = APIRouter()


class RunBody(BaseModel):
    prompt: str
    model: str | None = None
    options: dict = {}
    continue_from: str | None = None


class SteerBody(BaseModel):
    text: str


class ApproveBody(BaseModel):
    call_id: str
    approved: bool
    always: bool = False


class StreamBody(BaseModel):  # legacy inline stream (kept for compatibility)
    content: str
    model: str | None = None


def _queue(request: Request):
    q = getattr(request.app.state, "agent_queue", None)
    if q is None:
        raise HTTPException(status_code=503, detail="Agent queue isn't running.")
    return q


@router.post("/runs")
async def create_run(body: RunBody, request: Request) -> dict:
    if not body.prompt.strip():
        raise HTTPException(status_code=422, detail="prompt is required")
    return await _queue(request).enqueue(body.prompt, body.model, body.options, body.continue_from)


@router.get("/runs")
async def list_runs(request: Request) -> list[dict]:
    return await _queue(request).list_runs()


@router.get("/runs/{run_id}")
async def get_run(run_id: str, request: Request) -> dict:
    run = await _queue(request).get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")
    return run


@router.get("/runs/{run_id}/stream")
async def stream_run(run_id: str, request: Request) -> StreamingResponse:
    q = _queue(request)
    run = await q.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="run not found")

    async def gen():
        replay, live = await q.subscribe(run_id)
        try:
            for d in replay:
                yield _sse(d)
            if live is None:  # terminal run — replay only
                yield _sse({"type": "done", "session_id": run_id})
                return
            while True:
                try:
                    item = await asyncio.wait_for(live.get(), timeout=25)
                except asyncio.TimeoutError:
                    yield HEARTBEAT  # keep proxies/browsers from closing an idle queue wait
                    continue
                if item is None:
                    return
                yield _sse(item)
        finally:
            if live is not None:  # detach so the worker stops feeding a dead client
                q.unsubscribe(run_id, live)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/runs/{run_id}/steer")
async def steer_run(run_id: str, body: SteerBody, request: Request) -> dict:
    return await _queue(request).steer(run_id, body.text)


@router.post("/runs/{run_id}/cancel")
async def cancel_run(run_id: str, request: Request) -> dict:
    return await _queue(request).cancel(run_id)


@router.delete("/runs/{run_id}")
async def delete_run(run_id: str, request: Request) -> dict:
    return await _queue(request).delete(run_id)


@router.post("/approve")
async def approve(body: ApproveBody) -> dict:
    return {"ok": service.resolve_approval(body.call_id, body.approved, body.always)}


@router.post("/stream")
async def stream(body: StreamBody, request: Request) -> StreamingResponse:
    """Legacy one-shot inline stream (pre-queue clients)."""

    async def gen():
        async for frame in service.run_agent(request.app, body.model, body.content):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
