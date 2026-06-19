"""Chat business logic: session/message persistence + the streaming generator.

The streaming generator persists the user message, streams the assistant tokens from the
provider, and persists the assembled assistant message — even if the client disconnects
mid-stream (partial answer is saved in the ``finally`` block).
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from sqlmodel import select

from gild.config import get_settings
from gild.db.engine import SessionLocal
from gild.kernel.activity import activity
from gild.net import OfflineBlockedError
from gild.providers.base import ChatMessage as ProviderMessage
from gild.providers.base import ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

from .models import ChatMessage, ChatSession

settings = get_settings()


async def list_sessions() -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(ChatSession).order_by(ChatSession.created_at.desc()))
        ).all()
        return [r.model_dump() for r in rows]


async def create_session(title: str = "New chat", model: str | None = None) -> dict:
    async with SessionLocal() as db:
        sess = ChatSession(title=title, model=model)
        db.add(sess)
        await db.commit()
        await db.refresh(sess)
        return sess.model_dump()


async def get_messages(session_id: str) -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(ChatMessage)
                .where(ChatMessage.session_id == session_id)
                .order_by(ChatMessage.created_at)
            )
        ).all()
        return [r.model_dump() for r in rows]


async def delete_session(session_id: str) -> None:
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(ChatMessage).where(ChatMessage.session_id == session_id))
        ).all()
        for m in rows:
            await db.delete(m)
        sess = await db.get(ChatSession, session_id)
        if sess:
            await db.delete(sess)
        await db.commit()


async def _ensure_session(db: Any, session_id: str | None, model: str | None) -> ChatSession:
    if session_id:
        existing = await db.get(ChatSession, session_id)
        if existing:
            return existing
    sess = ChatSession(model=model)
    db.add(sess)
    await db.commit()
    await db.refresh(sess)
    return sess


def _title_from(content: str) -> str:
    """A concise session title from the first user message (whitespace-collapsed, ~48 chars)."""
    s = " ".join(content.strip().split())
    if not s:
        return "New chat"
    return s[:48].rstrip() + "…" if len(s) > 48 else s


async def run_chat_stream(
    app: Any,
    session_id: str | None,
    model: str | None,
    content: str,
    options: dict | None = None,
) -> AsyncIterator[Frame]:
    providers = app.state.providers
    provider = providers.get("ollama") or providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider is configured.", code="no_provider")
        return

    model = model or settings.default_model

    # Persist the user message and load history.
    async with SessionLocal() as db:
        sess = await _ensure_session(db, session_id, model)
        sid = sess.id
        if not sess.model:
            sess.model = model
        if not session_id:  # brand-new session → name it from the first message
            sess.title = _title_from(content)
        db.add(sess)
        db.add(ChatMessage(session_id=sid, role="user", content=content))
        await db.commit()
        history = (
            await db.exec(
                select(ChatMessage)
                .where(ChatMessage.session_id == sid)
                .order_by(ChatMessage.created_at)
            )
        ).all()
        msgs = [ProviderMessage(role=m.role, content=m.content) for m in history]

    req = ChatRequest(model=model, messages=msgs, options=options or {})
    acc: list[str] = []
    state = {"assistant_id": None, "persisted": False}
    act = activity.start("chat", _title_from(content), model)

    async def _persist_assistant() -> None:
        if state["persisted"]:
            return
        state["persisted"] = True
        text = "".join(acc)
        if not text:
            return
        async with SessionLocal() as db:
            msg = ChatMessage(session_id=sid, role="assistant", content=text)
            db.add(msg)
            await db.commit()
            await db.refresh(msg)
            state["assistant_id"] = msg.id

    try:
        async for frame in provider.chat_stream(req):
            if act.cancelled.is_set():  # stopped from the System cockpit
                break
            if frame.type == "token":
                acc.append(frame.content)
                act.on_token()
            yield frame
        await _persist_assistant()
        yield DoneFrame(session_id=sid, message_id=state["assistant_id"])
    except OfflineBlockedError as exc:
        yield ErrorFrame(message=str(exc), code="offline_blocked")
    except Exception as exc:  # noqa: BLE001 — surface a graceful error frame, not a 500 mid-stream
        yield ErrorFrame(message=f"Chat failed: {exc}", code="internal")
    finally:
        activity.finish(act.id)
        # Covers client disconnect (GeneratorExit) — saves the partial answer.
        await _persist_assistant()
