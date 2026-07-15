"""Voice HTTP API, mounted at /api/m/voice.

Local Whisper transcription (audio arrives as a raw WAV request body) plus streamed AI meeting-note
synthesis. No audio is stored; it is decoded, transcribed, and discarded.
"""

from __future__ import annotations

import orjson
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS

from . import service

router = APIRouter()

MAX_AUDIO_BYTES = 60_000_000  # ~60MB WAV ≈ 15 min mono 16-bit @16k; generous upper bound


def _sse(data: dict) -> bytes:
    return b"data: " + orjson.dumps(data) + b"\n\n"


@router.get("/status")
async def status() -> dict:
    return await service.status()


class ModelBody(BaseModel):
    model: str


@router.post("/model")
async def set_model(body: ModelBody) -> dict:
    return await service.set_model(body.model)


@router.post("/warm")
async def warm() -> dict:
    return await service.warm()


@router.post("/transcribe")
async def transcribe(request: Request) -> dict:
    """Transcribe a WAV posted as the raw request body. Optional ?model= override."""
    data = await request.body()
    if not data:
        return {"text": "", "language": None, "error": "no_audio"}
    if len(data) > MAX_AUDIO_BYTES:
        return {"text": "", "language": None, "error": "too_large"}
    model = request.query_params.get("model") or None
    return await service.transcribe(data, model)


class NotesBody(BaseModel):
    transcript: str
    title: str = ""


@router.post("/notes")
async def notes(body: NotesBody, request: Request) -> StreamingResponse:
    async def gen():
        async for ev in service.notes_stream(request.app, body.transcript, body.title):
            yield _sse(ev)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)
