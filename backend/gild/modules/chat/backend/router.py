"""Chat HTTP API, mounted at /api/m/chat."""

from __future__ import annotations

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from gild.streaming.sse import SSE_HEADERS, encode

from . import attachments, personas, service

router = APIRouter()


class StreamBody(BaseModel):
    content: str = ""
    session_id: str | None = None
    model: str | None = None
    options: dict = {}  # provider passthrough, e.g. num_gpu / num_ctx for hybrid serving
    # Regenerate the LAST assistant answer: deletes it and re-streams from history
    # (content is ignored; session_id is required).
    regenerate: bool = False
    persona_id: str | None = None  # selected persona → its system prompt is applied + snapshotted
    remember: bool = False  # recall relevant memories in, distill new facts out
    regenerate_modifier: str | None = None  # shorter|longer|simpler|formal|detail


class CreateSessionBody(BaseModel):
    title: str = "New chat"
    model: str | None = None


class SavedBody(BaseModel):
    saved: bool = True


class PersonaBody(BaseModel):
    label: str
    system_prompt: str = ""
    emoji: str = ""


@router.post("/stream")
async def chat_stream(body: StreamBody, request: Request) -> StreamingResponse:
    async def gen():
        async for frame in service.run_chat_stream(
            request.app, body.session_id, body.model, body.content, body.options,
            regenerate=body.regenerate,
            persona_id=body.persona_id,
            remember=body.remember,
            regenerate_modifier=body.regenerate_modifier,
        ):
            yield encode(frame)

    return StreamingResponse(gen(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.get("/personas")
async def personas_list() -> list[dict]:
    return await personas.list_personas()


@router.post("/personas")
async def personas_create(body: PersonaBody) -> dict:
    return await personas.create_persona(body.label, body.system_prompt, body.emoji)


@router.delete("/personas/{persona_id}")
async def personas_delete(persona_id: str) -> dict:
    return {"ok": await personas.delete_persona(persona_id)}


@router.post("/attachments/upload")
async def attachments_upload(
    request: Request,
    files: list[UploadFile] = File(...),
    session_id: str | None = Form(default=None),
    save_to_workspace: bool = Form(default=True),
) -> dict:
    """Attach files to a chat. Creates the session if the chat hasn't been sent to yet, and
    returns its id so the client can adopt it."""
    sid = (session_id or "").strip()
    if not sid:
        sid = (await service.create_session())["id"]
    items = await attachments.attach(request.app, sid, files, saved=save_to_workspace)
    return {"session_id": sid, "attachments": items}


@router.get("/attachments/{session_id}")
async def attachments_list(session_id: str) -> list[dict]:
    return await attachments.list_for_session(session_id)


@router.post("/attachments/item/{attachment_id}/saved")
async def attachments_set_saved(attachment_id: str, body: SavedBody) -> dict:
    """Flip one attachment between "kept in the Workspace" and "this chat only"."""
    return await attachments.set_saved(attachment_id, body.saved) or {}


@router.delete("/attachments/item/{attachment_id}")
async def attachments_delete(attachment_id: str) -> dict:
    await attachments.detach(attachment_id)
    return {"ok": True}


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
