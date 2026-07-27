"""Chat business logic: session/message persistence + the streaming generator.

The streaming generator persists the user message, streams the assistant tokens from the
provider, and persists the assembled assistant message — even if the client disconnects
mid-stream (partial answer is saved in the ``finally`` block).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

from sqlmodel import select

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.kernel.activity import activity
from gild.log import get_logger
from gild.net import OfflineBlockedError
from gild.providers.base import ChatMessage as ProviderMessage
from gild.providers.base import ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

from .models import ChatMessage, ChatSession
from .personas import get_persona

log = get_logger("gild.chat")
_bg_tasks: set[asyncio.Task] = set()  # keep strong refs so fire-and-forget distills aren't GC'd

# Regenerate reshaping modifiers (feature 3) → the instruction folded into the system block.
# Self-contained (the prior answer is truncated out of the regenerate context, so these must NOT
# reference "your previous answer" — the model can't see it).
_MODIFIERS: dict[str, str] = {
    "shorter": "Answer concisely — just the essentials, no preamble or filler.",
    "longer": "Give a thorough, detailed, comprehensive answer.",
    "simpler": "Explain simply and from first principles, assuming little background knowledge.",
    "formal": "Answer in a formal, professional tone.",
    "detail": "Answer with extra depth, concrete examples, and specifics.",
}


def _build_system(persona_prompt: str, recalls: list[dict], modifier: str | None) -> str:
    """Assemble the leading system message from persona + recalled memories + a regen modifier."""
    parts: list[str] = []
    if persona_prompt and persona_prompt.strip():
        parts.append(persona_prompt.strip())
    lines = [f"- {(m.get('text') or '').strip()}" for m in (recalls or []) if (m.get("text") or "").strip()]
    if lines:
        parts.append(
            "What you remember about the user (use only if relevant; don't mention this list "
            # Pinned come first and are bounded upstream (≤12) so this never drops a pinned memory.
            "unless asked):\n" + "\n".join(lines[:20])
        )
    if modifier:
        parts.append(modifier)
    return "\n\n".join(parts).strip()


async def _bg_distill(app: Any, convo: str, sid: str, model: str | None) -> None:
    """Fire-and-forget: distill durable facts from the latest exchange (memory-aware chat).

    Uses the session's model (already loaded) so the background call can't cause model-eviction
    thrash; distill_messages is single-flight so these never stack on the GPU."""
    try:
        from gild.modules.memory.backend import service as memory_service

        await memory_service.distill_messages(app, convo, session_id=sid, source="chat", model=model)
    except Exception as exc:  # noqa: BLE001 — background best-effort, never surfaces
        log.warning("chat auto-distill failed: %s", exc)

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
    _session_locks.pop(session_id, None)  # don't leak the per-session write lock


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


# Per-session write serialization: an aborted stream's teardown-persist runs as a decoupled
# task, so without this a fast follow-up (interject/regenerate) could read/delete history
# BEFORE the partial answer lands, corrupting message order.
_session_locks: dict[str, asyncio.Lock] = {}


async def run_chat_stream(
    app: Any,
    session_id: str | None,
    model: str | None,
    content: str,
    options: dict | None = None,
    regenerate: bool = False,
    persona_id: str | None = None,
    remember: bool = False,
    regenerate_modifier: str | None = None,
) -> AsyncIterator[Frame]:
    providers = app.state.providers
    provider = providers.get("ollama") or providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider is configured.", code="no_provider")
        return

    model = model or settings.default_model
    if not regenerate and not (content or "").strip():
        yield ErrorFrame(message="Empty message.", code="bad_request")
        return

    # Resolve the persona's system prompt up front (its own DB session) so the write blocks below
    # can snapshot it onto the chat session.
    persona_prompt_new: str | None = None
    if persona_id:
        p = await get_persona(persona_id)
        persona_prompt_new = (p or {}).get("system_prompt", "") if p else None

    lock = _session_locks.setdefault(session_id, asyncio.Lock()) if session_id else None
    acquired = False
    if lock is not None:
        await lock.acquire()
        acquired = True

    try:
        delete_ids: list[str] = []  # regenerate: old answer rows, replaced only on SUCCESS
        persona_prompt = ""  # the system prompt actually used this run
        mem_query = ""  # what to recall memories against
        if regenerate:
            if not session_id:
                yield ErrorFrame(message="Nothing to regenerate.", code="bad_request")
                return
            async with SessionLocal() as db:
                sess = await db.get(ChatSession, session_id)
                history = (
                    await db.exec(
                        select(ChatMessage)
                        .where(ChatMessage.session_id == session_id)
                        .order_by(ChatMessage.created_at)
                    )
                ).all()
                last_user = max((i for i, m in enumerate(history) if m.role == "user"), default=-1)
                if last_user < 0:
                    yield ErrorFrame(message="Nothing to regenerate.", code="bad_request")
                    return
                # Don't delete yet — a failed regeneration must never lose the old answer.
                delete_ids = [m.id for m in history[last_user + 1 :]]
                history = history[: last_user + 1]
                sid = session_id
                persona_prompt = sess.system_prompt if sess else ""  # frozen persona from the session
                msgs = [ProviderMessage(role=m.role, content=m.content) for m in history]
            mem_query = history[last_user].content
            label = f"regenerate: {_title_from(history[last_user].content)}"
        else:
            # Persist the user message and load history.
            async with SessionLocal() as db:
                sess = await _ensure_session(db, session_id, model)
                sid = sess.id
                if not sess.model:
                    sess.model = model
                if not session_id:  # brand-new session → name it from the first message
                    sess.title = _title_from(content)
                if persona_prompt_new is not None:  # a persona was chosen — snapshot it onto the session
                    sess.persona_id = persona_id
                    sess.system_prompt = persona_prompt_new
                db.add(sess)
                db.add(ChatMessage(session_id=sid, role="user", content=content))
                await db.commit()
                persona_prompt = sess.system_prompt
                history = (
                    await db.exec(
                        select(ChatMessage)
                        .where(ChatMessage.session_id == sid)
                        .order_by(ChatMessage.created_at)
                    )
                ).all()
                msgs = [ProviderMessage(role=m.role, content=m.content) for m in history]
            mem_query = content
            label = _title_from(content)

        # ── Assemble the leading system message: persona + memories + regen modifier ──
        # Pinned memories are ALWAYS in context (that's what pinning means); relevant recalled
        # memories are added only when the Remember toggle is on. Deduped, pinned first.
        recalls: list[dict] = []
        try:
            from gild.modules.memory.backend import service as memory_service

            pinned = await memory_service.pinned_memories(limit=12)
            hits = (
                await memory_service.recall(mem_query, k=6) if remember and mem_query.strip() else []
            )
            seen: set[str] = set()
            for m in [*pinned, *hits]:
                key = (m.get("text") or "").strip().lower()
                if key and key not in seen:
                    seen.add(key)
                    recalls.append(m)
        except Exception as exc:  # noqa: BLE001 — memory is an enhancement, never fatal
            log.warning("chat memory recall failed: %s", exc)
        modifier = _MODIFIERS.get(regenerate_modifier or "") if regenerate else None
        system_text = _build_system(persona_prompt, recalls, modifier)
        if system_text:
            msgs = [ProviderMessage(role="system", content=system_text), *msgs]

        req = ChatRequest(model=model, messages=msgs, options=options or {})
        acc: list[str] = []
        state = {"assistant_id": None, "persisted": False, "success": False}
        act = activity.start("chat", label, model)
        started_at = utcnow()  # stamp the answer at generation START so it can't sort after a
        # user turn that arrives while this stream's teardown-persist is still in flight

        async def _persist_assistant() -> None:
            if state["persisted"]:
                return
            state["persisted"] = True
            text = "".join(acc)
            if not text:
                return
            if delete_ids and not state["success"]:
                return  # failed/aborted regenerate — never replace the old answer with a partial
            async with SessionLocal() as db:
                for did in delete_ids:  # regenerate succeeded — replace the old answer now
                    old = await db.get(ChatMessage, did)
                    if old:
                        await db.delete(old)
                msg = ChatMessage(
                    session_id=sid, role="assistant", content=text, created_at=started_at
                )
                db.add(msg)
                await db.commit()
                await db.refresh(msg)
                state["assistant_id"] = msg.id

        try:
            errored = False
            async for frame in provider.chat_stream(req):
                if act.cancelled.is_set():  # stopped from the System cockpit
                    break
                if frame.type == "token":
                    acc.append(frame.content)
                    act.on_token()
                elif frame.type == "error":  # providers signal mid-stream failure via an error frame
                    errored = True
                yield frame
            if not errored:  # only a clean stream may replace an old answer on regenerate
                state["success"] = True
            await _persist_assistant()
            if remember and state["assistant_id"]:
                # Learn from just the latest exchange in the background (cheap, deduped, single-flight).
                convo = f"user: {mem_query}\nassistant: {''.join(acc)}"
                task = asyncio.create_task(_bg_distill(app, convo, sid, model))
                _bg_tasks.add(task)
                task.add_done_callback(_bg_tasks.discard)
            yield DoneFrame(session_id=sid, message_id=state["assistant_id"])
        except OfflineBlockedError as exc:
            yield ErrorFrame(message=str(exc), code="offline_blocked")
        except Exception as exc:  # noqa: BLE001 — graceful error frame, not a 500 mid-stream
            yield ErrorFrame(message=f"Chat failed: {exc}", code="internal")
        finally:
            activity.finish(act.id)
            # Covers client disconnect (GeneratorExit) — saves the partial answer.
            await _persist_assistant()
    finally:
        if acquired and lock is not None:
            lock.release()
