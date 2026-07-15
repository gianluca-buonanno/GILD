"""Memory business logic: hybrid recall (vector + FTS5 via RRF), distillation, import/export."""

from __future__ import annotations

import asyncio
import re
from typing import Any

import orjson
from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal, engine
from gild.providers.base import ChatMessage, ChatRequest
from gild.vector import embed as embedder
from gild.vector.fts import FtsIndex
from gild.vector.hybrid import fused_ids
from gild.vector.store import LanceStore

from .models import MemoryItem

settings = get_settings()
_store = LanceStore()
_fts = FtsIndex("memory_fts")
COLLECTION = "memory"

_DISTILL_SYS = (
    "You extract durable, reusable memories about the USER from a conversation: stable facts, "
    "preferences, goals, and important context worth remembering long-term. Ignore transient "
    'chit-chat. Return ONLY a JSON array of objects like {"kind":"fact|preference|goal","text":"..."} '
    "with 0 to 5 concise items. No prose, no code fences."
)


_GOAL_RE = re.compile(
    r"(\bi (?:want|plan|aim|intend|need|hope|would like) to\b|\bmy goal\b|\bgoal\s*:|\bplanning to\b|\bworking (?:on|toward)\b)",
    re.I,
)
_PREF_RE = re.compile(
    r"\b(i (?:like|love|prefer|hate|dislike|enjoy|avoid|always|never)|prefers?|my favou?rite|favou?rite)\b", re.I
)


def classify_kind(text: str) -> str:
    """Lightweight, deterministic kind guess so the manual add box needs no 'kind' picker."""
    if _GOAL_RE.search(text):
        return "goal"
    if _PREF_RE.search(text):
        return "preference"
    return "fact"


async def write_memory(
    text: str,
    kind: str = "fact",
    source: str | None = "manual",
    session_id: str | None = None,
    pinned: bool = False,
) -> dict:
    if kind == "auto":
        kind = classify_kind(text)
    item = MemoryItem(text=text, kind=kind, source=source, session_id=session_id, pinned=pinned)
    async with SessionLocal() as db:
        db.add(item)
        await db.commit()
        await db.refresh(item)
        data = item.model_dump()
    vector = await run_in_threadpool(embedder.embed_one, text)
    _store.upsert(COLLECTION, [{"id": item.id, "text": text, "vector": vector}], embedder.DIM)
    await _fts.index(item.id, text)
    return data


async def recall(query: str, k: int = 6) -> list[dict]:
    fused = await fused_ids(_store, COLLECTION, _fts, query, k)
    if not fused:
        return []
    async with SessionLocal() as db:
        out: list[dict] = []
        for mid in fused:
            item = await db.get(MemoryItem, mid)
            if item:
                out.append(item.model_dump())
        return out


async def list_memories(limit: int = 500) -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(MemoryItem)
                .order_by(MemoryItem.pinned.desc(), MemoryItem.created_at.desc())
                .limit(limit)
            )
        ).all()
        data = [r.model_dump() for r in rows]
    # Attach the originating chat's title for provenance (soft-coupled by table name).
    sids = list({d["session_id"] for d in data if d.get("session_id")})
    if sids:
        placeholders = ",".join("?" * len(sids))
        async with engine.begin() as conn:
            res = await conn.exec_driver_sql(
                f"SELECT id, title FROM chat_sessions WHERE id IN ({placeholders})", tuple(sids)
            )
            titles = {r[0]: r[1] for r in res.fetchall()}
        for d in data:
            d["session_title"] = titles.get(d.get("session_id"))
    return data


async def update_memory(item_id: str, text: str | None = None, kind: str | None = None) -> dict | None:
    async with SessionLocal() as db:
        item = await db.get(MemoryItem, item_id)
        if not item:
            return None
        new_text = (text or "").strip()
        text_changed = bool(new_text) and new_text != item.text
        if text_changed:
            item.text = new_text
        if kind:
            item.kind = classify_kind(item.text) if kind == "auto" else kind
        item.updated_at = utcnow()
        db.add(item)
        await db.commit()
        await db.refresh(item)
        data = item.model_dump()
        final_text = item.text
    if text_changed:
        vector = await run_in_threadpool(embedder.embed_one, final_text)
        _store.upsert(COLLECTION, [{"id": item_id, "text": final_text, "vector": vector}], embedder.DIM)
        await _fts.index(item_id, final_text)
    return data


async def set_pinned(item_id: str, pinned: bool) -> dict | None:
    async with SessionLocal() as db:
        item = await db.get(MemoryItem, item_id)
        if not item:
            return None
        item.pinned = bool(pinned)
        item.updated_at = utcnow()
        db.add(item)
        await db.commit()
        await db.refresh(item)
        return item.model_dump()


async def pinned_memories(limit: int = 20) -> list[dict]:
    """Explicitly pinned memories — always injected into chat regardless of the Remember toggle."""
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(MemoryItem)
                .where(MemoryItem.pinned.is_(True))
                .order_by(MemoryItem.created_at.desc())
                .limit(limit)
            )
        ).all()
        return [r.model_dump() for r in rows]


async def delete_memory(item_id: str) -> None:
    async with SessionLocal() as db:
        item = await db.get(MemoryItem, item_id)
        if item:
            await db.delete(item)
            await db.commit()
    _store.delete(COLLECTION, [item_id])
    await _fts.remove(item_id)


async def stats() -> dict:
    async with SessionLocal() as db:
        n = len((await db.exec(select(MemoryItem))).all())
    return {"count": n, "vectors": _store.count(COLLECTION)}


_EXPORT_FIELDS = ("kind", "text", "source", "session_id", "pinned", "created_at")


async def export_memories() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(MemoryItem).order_by(MemoryItem.created_at))).all()
        return [{k: r.model_dump()[k] for k in _EXPORT_FIELDS} for r in rows]


async def import_memories(items: list[dict]) -> int:
    count = 0
    for it in items:
        text = (it.get("text") or "").strip()
        if not text:
            continue
        await write_memory(
            text,
            kind=it.get("kind", "fact"),
            source=it.get("source", "import"),
            session_id=it.get("session_id"),
            pinned=bool(it.get("pinned", False)),
        )
        count += 1
    return count


def _parse_json_array(raw: str) -> list[dict]:
    try:
        val = orjson.loads(raw)
        return val if isinstance(val, list) else []
    except orjson.JSONDecodeError:
        pass
    m = re.search(r"\[.*\]", raw, re.S)
    if m:
        try:
            val = orjson.loads(m.group(0))
            return val if isinstance(val, list) else []
        except orjson.JSONDecodeError:
            return []
    return []


# Single-flight: at most one distill runs at a time. This (a) stops background distills stacking
# and competing on the single GPU, and (b) makes the read-check-write dedup atomic across callers.
_distill_lock = asyncio.Lock()


async def distill_messages(
    app: Any,
    convo: str,
    session_id: str | None = None,
    source: str = "distill",
    model: str | None = None,
) -> list[dict]:
    """Extract atomic memories from an AD-HOC conversation string (e.g. just the last exchange).

    Powers memory-aware chat: distilling only the newest turn keeps it cheap. Uses the caller's
    model (the already-loaded chat model) to avoid per-turn model-eviction thrash. Single-flight:
    if a distill is already running, this one is skipped (best-effort — it'll be caught next turn).
    Deduped against existing memories; saves up to 5."""
    convo = (convo or "").strip()[:6000]
    if not convo:
        return []
    if _distill_lock.locked():
        return []  # a distill is already in flight — don't stack GPU work
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        return []
    async with _distill_lock:
        req = ChatRequest(
            model=model or settings.default_model,
            messages=[
                ChatMessage(role="system", content=_DISTILL_SYS),
                ChatMessage(role="user", content=convo),
            ],
            options={"temperature": 0},
        )
        acc: list[str] = []
        async for frame in provider.chat_stream(req):
            if frame.type == "token":
                acc.append(frame.content)

        candidates = _parse_json_array("".join(acc))
        seen = {m["text"].strip().lower() for m in await list_memories(500)}
        created: list[dict] = []
        for c in candidates[:5]:
            text = (c.get("text") or "").strip() if isinstance(c, dict) else ""
            if not text or text.lower() in seen:
                continue
            seen.add(text.lower())
            created.append(
                await write_memory(text, kind=c.get("kind", "fact"), source=source, session_id=session_id)
            )
        return created


async def distill_session(app: Any, session_id: str) -> list[dict]:
    """Read a whole chat session (soft-coupled by table name) and extract atomic memories."""
    async with engine.begin() as conn:
        res = await conn.exec_driver_sql(
            "SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at",
            (session_id,),
        )
        msgs = res.fetchall()
    convo = "\n".join(f"{r[0]}: {r[1]}" for r in msgs)
    return await distill_messages(app, convo, session_id=session_id, source=f"distill:{session_id}")
