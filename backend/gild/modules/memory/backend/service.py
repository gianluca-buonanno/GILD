"""Memory business logic: hybrid recall (vector + FTS5 via RRF), distillation, import/export."""

from __future__ import annotations

import re
from typing import Any

import orjson
from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.engine import SessionLocal, engine
from gild.providers.base import ChatMessage, ChatRequest
from gild.vector import embed as embedder
from gild.vector.recall import rrf_fuse
from gild.vector.store import LanceStore

from . import fts
from .models import MemoryItem

settings = get_settings()
_store = LanceStore()
COLLECTION = "memory"

_DISTILL_SYS = (
    "You extract durable, reusable memories about the USER from a conversation: stable facts, "
    "preferences, goals, and important context worth remembering long-term. Ignore transient "
    'chit-chat. Return ONLY a JSON array of objects like {"kind":"fact|preference|goal","text":"..."} '
    "with 0 to 5 concise items. No prose, no code fences."
)


async def write_memory(
    text: str,
    kind: str = "fact",
    source: str | None = "manual",
    session_id: str | None = None,
    pinned: bool = False,
) -> dict:
    item = MemoryItem(text=text, kind=kind, source=source, session_id=session_id, pinned=pinned)
    async with SessionLocal() as db:
        db.add(item)
        await db.commit()
        await db.refresh(item)
        data = item.model_dump()
    vector = await run_in_threadpool(embedder.embed_one, text)
    _store.upsert(COLLECTION, [{"id": item.id, "text": text, "vector": vector}], embedder.DIM)
    await fts.index(item.id, text)
    return data


async def recall(query: str, k: int = 6) -> list[dict]:
    if not query.strip():
        return []
    qvec = await run_in_threadpool(embedder.embed_one, query)
    vector_hits = [h["id"] for h in _store.search(COLLECTION, qvec, k * 2)]
    keyword_hits = await fts.search(query, k * 2)
    fused = rrf_fuse([vector_hits, keyword_hits])[:k]
    if not fused:
        return []
    async with SessionLocal() as db:
        out: list[dict] = []
        for mid in fused:
            item = await db.get(MemoryItem, mid)
            if item:
                out.append(item.model_dump())
        return out


async def list_memories(limit: int = 200) -> list[dict]:
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(MemoryItem).order_by(MemoryItem.created_at.desc()).limit(limit))
        ).all()
        return [r.model_dump() for r in rows]


async def delete_memory(item_id: str) -> None:
    async with SessionLocal() as db:
        item = await db.get(MemoryItem, item_id)
        if item:
            await db.delete(item)
            await db.commit()
    _store.delete(COLLECTION, [item_id])
    await fts.remove(item_id)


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


async def distill_session(app: Any, session_id: str) -> list[dict]:
    """Read a chat session (soft-coupled by table name, not import) and extract atomic memories."""
    async with engine.begin() as conn:
        res = await conn.exec_driver_sql(
            "SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at",
            (session_id,),
        )
        msgs = res.fetchall()
    if not msgs:
        return []
    convo = "\n".join(f"{r[0]}: {r[1]}" for r in msgs)[:6000]

    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        return []
    req = ChatRequest(
        model=settings.default_model,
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
            await write_memory(text, kind=c.get("kind", "fact"), source=f"distill:{session_id}", session_id=session_id)
        )
    return created
