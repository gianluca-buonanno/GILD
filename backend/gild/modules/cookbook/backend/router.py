"""Cookbook HTTP API, mounted at /api/m/cookbook."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.schema import DoneFrame, ErrorFrame, ProgressFrame
from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


@router.get("/hardware")
async def hardware() -> dict:
    return await service.get_hardware()


@router.get("/scan")
async def scan() -> dict:
    return await service.get_hardware()


@router.get("/catalog")
async def catalog(request: Request, ctx: int | None = None) -> dict:
    return await service.get_catalog(request.app, ctx=ctx)


class ModelBody(BaseModel):
    model: str


@router.post("/pull")
async def pull(body: ModelBody, request: Request) -> StreamingResponse:
    provider = request.app.state.providers.get("ollama")

    async def gen():
        if provider is None:
            yield encode(ErrorFrame(message="Ollama provider is unavailable."))
            return
        try:
            async for ev in provider.pull(body.model):
                status = ev.get("status", "")
                total = ev.get("total")
                completed = ev.get("completed")
                pct = round(completed / total * 100, 1) if total and completed is not None else None
                yield encode(ProgressFrame(status=status, completed=completed, total=total, percent=pct))
                if status == "success":
                    yield encode(DoneFrame(model=body.model))
                    return
            yield encode(DoneFrame(model=body.model))
        except Exception as exc:  # noqa: BLE001
            yield encode(ErrorFrame(message=f"Pull failed: {exc}"))

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/delete")
async def delete(body: ModelBody, request: Request) -> dict:
    provider = request.app.state.providers.get("ollama")
    if provider is None:
        return {"ok": False}
    return {"ok": await provider.delete_model(body.model)}
