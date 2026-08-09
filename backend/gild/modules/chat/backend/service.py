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
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame, SourcesFrame

from .models import ChatMessage, ChatSession
from .personas import get_persona

log = get_logger("gild.chat")
_bg_tasks: set[asyncio.Task] = set()  # keep strong refs so fire-and-forget distills aren't GC'd

# ── Regenerate reshaping modifiers ───────────────────────────────────────────
# Every entry is QUANTIFIED. Vague adjectives ("be thorough") produce answers indistinguishable
# from the default, which is exactly what these used to do. The directive is also emitted as its
# own system message AFTER the conversation (see _regen_directive) instead of being folded into
# the leading persona block, where it competed with the persona prompt + recalled memories.
_MODIFIERS: dict[str, str] = {
    "shorter": (
        "Answer in at most 120 words. Lead with the answer itself: no preamble, no restating the "
        "question, no closing summary. Cut background, caveats and hedging unless they change the "
        "answer. One tight paragraph, or a handful of short bullets."
    ),
    "longer": (
        "Answer at least three times as long as before, and make the extra length carry real "
        "content. Organise it under markdown headings: the direct answer first, then background, "
        "then at least two worked examples, then edge cases and common mistakes. Do not stop at a "
        "summary while there is still substance to add."
    ),
    "simpler": (
        "Explain from first principles to a smart beginner with no background in this. Assume no "
        "jargon: define every technical term the first time you use it, lean on concrete everyday "
        "analogies, and keep sentences short. Prefer a plain walkthrough over formal notation."
    ),
    "formal": (
        "Write in a formal, professional register suitable for a business or academic document. "
        "Complete sentences in structured paragraphs. No contractions, slang, exclamation marks, "
        "emoji, or conversational asides. Measured, precise, impersonal."
    ),
    "detail": (
        "Maximise depth and specificity. For every claim, give the reasoning behind it, at least "
        "one concrete worked example using real values, the edge cases and failure modes, and the "
        "trade-offs against the alternatives. Quantify anything that can be quantified. Let the "
        "length follow from the depth — do not compress."
    ),
}

# Per-modifier sampling, merged OVER the caller's options (which only carry num_gpu / num_ctx).
# num_predict is the lever that actually moves answer length on Ollama — the prose directive alone
# loses to a model's default stopping habit. The temperature bump under "" is what makes a plain
# re-roll differ from the answer it replaces at all.
_MODIFIER_OPTIONS: dict[str, dict[str, Any]] = {
    "": {"temperature": 1.0, "top_p": 0.95},
    "shorter": {"temperature": 0.4, "num_predict": 400},
    "longer": {"temperature": 0.8, "num_predict": 3072},
    "simpler": {"temperature": 0.6, "num_predict": 1536},
    "formal": {"temperature": 0.4, "num_predict": 1536},
    "detail": {"temperature": 0.8, "num_predict": 3072},
}

_PREV_ANSWER_CHARS = 4000  # cap the reference draft so a long answer can't crowd out the history


def _build_system(persona_prompt: str, recalls: list[dict]) -> str:
    """Assemble the leading system message from the persona + recalled memories."""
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
    return "\n\n".join(parts).strip()


def _regen_directive(modifier: str | None, previous: str) -> str:
    """The trailing system message for a regenerate: the draft being replaced + how to reshape it.

    The previous answer rides along ONLY here, as reference — it is never persisted and never
    re-enters the stored history, so "shorter"/"longer" finally have something concrete to be
    shorter or longer *than*, and a plain re-roll can be told not to repeat itself.
    """
    parts: list[str] = []
    prev = (previous or "").strip()
    if prev:
        if len(prev) > _PREV_ANSWER_CHARS:
            prev = prev[:_PREV_ANSWER_CHARS].rstrip() + "\n…(truncated)"
        parts.append(
            "You already answered the user's last message once, with the draft below. It is being "
            "REPLACED: treat it purely as reference, never quote it back, and never mention that an "
            f"earlier attempt existed.\n\n<previous_answer>\n{prev}\n</previous_answer>"
        )
    instruction = _MODIFIERS.get(modifier or "")
    if instruction:
        parts.append(
            "Now answer the same question again, following this instruction exactly. It overrides "
            "any conflicting tone or length habit from earlier in this conversation.\n" + instruction
        )
    elif prev:
        parts.append(
            "Now answer the same question again, but genuinely differently: a different opening, a "
            "different structure, and different examples. Do not reuse the phrasing above."
        )
    return "\n\n".join(parts)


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
    from . import attachments  # local import: attachments pulls in the documents/vector stack

    # Detach first — a chat-private upload is deleted with its chat, a saved one stays in the
    # Workspace. Doing this before the session row goes keeps the FK satisfied.
    await attachments.clear_session(session_id)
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
        previous_answer = ""  # regenerate: the draft being replaced, passed as reference only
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
                previous_answer = next(
                    (m.content for m in reversed(history[last_user + 1 :]) if m.role == "assistant"),
                    "",
                )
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
                # Name the session from its first message. Checking the title (not `session_id`)
                # matters because attaching a file creates the session before anything is sent.
                if not session_id or sess.title == "New chat":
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

        # ── Assemble the leading system message: persona + recalled memories ──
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
        system_text = _build_system(persona_prompt, recalls)
        if system_text:
            msgs = [ProviderMessage(role="system", content=system_text), *msgs]

        # ── Attached files ────────────────────────────────────────────────────
        # Retrieval is scoped to THIS chat's attachments (never the whole workspace) and the block
        # sits after the conversation, next to the question it answers.
        cites: list[dict] = []
        try:
            from . import attachments

            attach_block, cites = await attachments.context_for(sid, mem_query)
            if attach_block:
                msgs = [*msgs, ProviderMessage(role="system", content=attach_block)]
        except Exception as exc:  # noqa: BLE001 — attachments enrich the answer, never gate it
            log.warning("chat attachment context failed: %s", exc)

        # The reshape directive goes LAST — after the whole conversation — so it is the most recent
        # instruction the model sees and outranks the persona's own tone/length habits.
        opts = dict(options or {})
        if regenerate:
            directive = _regen_directive(regenerate_modifier, previous_answer)
            if directive:
                msgs = [*msgs, ProviderMessage(role="system", content=directive)]
            key = regenerate_modifier or ""
            opts.update(_MODIFIER_OPTIONS.get(key) or _MODIFIER_OPTIONS[""])

        req = ChatRequest(model=model, messages=msgs, options=opts)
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
            if cites:  # tell the client what [1]/[2] refer to before the answer starts
                yield SourcesFrame(sources=cites)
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
