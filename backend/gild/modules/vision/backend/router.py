"""Screen Sage HTTP API, mounted at /api/m/vision."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild import vision_models as vmodels
from gild.streaming.sse import SSE_HEADERS, encode

from . import service

router = APIRouter()


@router.get("/health")
async def health() -> dict:
    return {"ok": True}


@router.get("/models")
async def models(request: Request) -> list[dict]:
    """Installed, vision-capable models (strongest first) for the panel's model picker."""
    return await service.vision_models(request.app)


class PrefBody(BaseModel):
    model: str | None = None


@router.get("/preference")
async def get_preference() -> dict:
    """The shared vision model preference (used by Screen Sage AND Documents OCR)."""
    return {"model": await vmodels.get_preference()}


@router.post("/preference")
async def set_preference(body: PrefBody) -> dict:
    await vmodels.set_preferred(body.model)
    return {"model": body.model}


class AskBody(BaseModel):
    image: str  # base64 PNG of the cropped selection (a data-URL prefix is tolerated)
    mode: str = "describe"  # describe | ocr | explain | ask
    prompt: str = ""
    model: str | None = None  # None => auto-pick the first installed vision model


@router.post("/ask")
async def ask(body: AskBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.run_vision(
            request.app, body.image, body.prompt, body.mode, body.model
        ):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
