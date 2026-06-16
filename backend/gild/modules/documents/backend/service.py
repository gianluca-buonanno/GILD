"""Documents business logic: CRUD, version snapshots on edit, revert, and AI suggest.

Every content change snapshots the PRIOR content as a version, so edits (including AI
suggestions the user accepts) are reviewable and undoable via revert.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from sqlmodel import select

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

from .models import Document, DocumentVersion

settings = get_settings()

SUGGEST_SYS = (
    "You are a precise document editor. Apply the user's instruction to the document. "
    "Return ONLY the full revised document — no commentary, no preamble, no code fences."
)


async def list_documents() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(Document).order_by(Document.updated_at.desc()))).all()
        return [{"id": r.id, "title": r.title, "kind": r.kind, "updated_at": r.updated_at} for r in rows]


async def get_document(doc_id: str) -> dict | None:
    async with SessionLocal() as db:
        d = await db.get(Document, doc_id)
        return d.model_dump() if d else None


async def create_document(title: str = "Untitled", kind: str = "markdown", content: str = "") -> dict:
    async with SessionLocal() as db:
        d = Document(title=title, kind=kind, content=content)
        db.add(d)
        await db.commit()
        await db.refresh(d)
        return d.model_dump()


async def update_document(
    doc_id: str, content: str | None = None, title: str | None = None, note: str = "edit"
) -> dict | None:
    async with SessionLocal() as db:
        d = await db.get(Document, doc_id)
        if not d:
            return None
        if content is not None and content != d.content:
            db.add(DocumentVersion(document_id=doc_id, content=d.content, note=note))
            d.content = content
        if title is not None:
            d.title = title
        d.updated_at = utcnow()
        db.add(d)
        await db.commit()
        await db.refresh(d)
        return d.model_dump()


async def delete_document(doc_id: str) -> None:
    async with SessionLocal() as db:
        versions = (
            await db.exec(select(DocumentVersion).where(DocumentVersion.document_id == doc_id))
        ).all()
        for v in versions:
            await db.delete(v)
        d = await db.get(Document, doc_id)
        if d:
            await db.delete(d)
        await db.commit()


async def list_versions(doc_id: str) -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(DocumentVersion)
                .where(DocumentVersion.document_id == doc_id)
                .order_by(DocumentVersion.created_at.desc())
            )
        ).all()
        return [
            {"id": r.id, "note": r.note, "created_at": r.created_at, "preview": r.content[:120]}
            for r in rows
        ]


async def revert_document(doc_id: str, version_id: str) -> dict | None:
    async with SessionLocal() as db:
        v = await db.get(DocumentVersion, version_id)
        d = await db.get(Document, doc_id)
        if not v or not d or v.document_id != doc_id:
            return None
        db.add(DocumentVersion(document_id=doc_id, content=d.content, note="pre-revert"))
        d.content = v.content
        d.updated_at = utcnow()
        db.add(d)
        await db.commit()
        await db.refresh(d)
        return d.model_dump()


async def suggest_stream(
    app: Any, doc_id: str, instruction: str, model: str | None = None
) -> AsyncIterator[Frame]:
    d = await get_document(doc_id)
    if not d:
        yield ErrorFrame(message="document not found")
        return
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider available.")
        return
    model = model or settings.default_model
    user = f"INSTRUCTION:\n{instruction}\n\nDOCUMENT ({d['kind']}):\n{d['content']}"
    req = ChatRequest(
        model=model,
        messages=[
            ChatMessage(role="system", content=SUGGEST_SYS),
            ChatMessage(role="user", content=user),
        ],
        options={"temperature": 0.2},
    )
    async for frame in provider.chat_stream(req):
        if frame.type in ("token", "error"):
            yield frame
    yield DoneFrame(model=model)
