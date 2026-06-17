"""Library logic: stream-index local files into the vector + FTS stores, then answer questions
with cited excerpts via hybrid recall (vector + FTS5 fused with RRF) over the `library` collection.
All local — the model only ever sees excerpts from files the user explicitly added.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.engine import SessionLocal
from gild.providers.base import ChatMessage, ChatRequest
from gild.vector import embed as embedder
from gild.vector.recall import rrf_fuse
from gild.vector.store import LanceStore

from . import fts, ingest
from .models import LibraryChunk, LibrarySource

settings = get_settings()
_store = LanceStore()
COLLECTION = "library"
CHUNK_CTX = 1100  # max chars per excerpt fed to the model

_ASK_SYS = (
    "You answer using ONLY the user's provided document excerpts. Cite sources inline as [1], [2] "
    "matching the numbered excerpts. If the answer isn't in the excerpts, say so plainly — do not "
    "invent. Be concise and accurate. End with a '## Sources' list mapping each number to its file."
)


async def list_sources() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(LibrarySource).order_by(LibrarySource.created_at.desc()))).all()
        return [r.model_dump() for r in rows]


async def add_source(path_str: str) -> AsyncIterator[dict]:
    """Index a folder or file, streaming progress (source / progress / done / error frames)."""
    p = Path((path_str or "").strip().strip('"'))
    if not p.exists():
        yield {"type": "error", "message": f"Path not found: {p}"}
        return

    async with SessionLocal() as db:
        src = LibrarySource(path=str(p), kind="file" if p.is_file() else "folder", status="indexing")
        db.add(src)
        await db.commit()
        await db.refresh(src)
        sid = src.id
    yield {"type": "source", "id": sid, "path": str(p)}

    try:
        files = await run_in_threadpool(ingest.walk_files, p)
        yield {"type": "progress", "status": f"Found {len(files)} supported files", "completed": 0, "total": len(files)}
        total_chunks = 0
        for idx, f in enumerate(files):
            text = await run_in_threadpool(ingest.extract_text, f)
            chunks = ingest.chunk_text(text)
            if chunks:
                vectors = await run_in_threadpool(embedder.embed, chunks)
                rows: list[dict] = []
                async with SessionLocal() as db:
                    for i, ch in enumerate(chunks):
                        c = LibraryChunk(source_id=sid, doc_path=str(f), title=f.name, ordinal=i, text=ch)
                        db.add(c)
                        rows.append({"id": c.id, "text": ch, "vector": vectors[i]})
                    await db.commit()
                _store.upsert(COLLECTION, rows, embedder.DIM)
                await fts.index_many([(r["id"], r["text"]) for r in rows])
                total_chunks += len(chunks)
            yield {
                "type": "progress",
                "status": f.name,
                "completed": idx + 1,
                "total": len(files),
                "chunks": total_chunks,
            }

        async with SessionLocal() as db:
            src = await db.get(LibrarySource, sid)
            if src:
                src.status = "ready"
                src.file_count = len(files)
                src.chunk_count = total_chunks
                db.add(src)
                await db.commit()
        yield {"type": "done", "file_count": len(files), "chunk_count": total_chunks}
    except Exception as exc:  # noqa: BLE001
        async with SessionLocal() as db:
            src = await db.get(LibrarySource, sid)
            if src:
                src.status = "error"
                src.note = str(exc)[:300]
                db.add(src)
                await db.commit()
        yield {"type": "error", "message": str(exc)}


async def delete_source(source_id: str) -> None:
    async with SessionLocal() as db:
        chunks = (await db.exec(select(LibraryChunk).where(LibraryChunk.source_id == source_id))).all()
        ids = [c.id for c in chunks]
        for c in chunks:
            await db.delete(c)
        src = await db.get(LibrarySource, source_id)
        if src:
            await db.delete(src)
        await db.commit()
    _store.delete(COLLECTION, ids)
    await fts.remove_many(ids)


async def recall(query: str, k: int = 6) -> list[dict]:
    if not query.strip():
        return []
    qvec = await run_in_threadpool(embedder.embed_one, query)
    vector_hits = [h["id"] for h in _store.search(COLLECTION, qvec, k * 3)]
    keyword_hits = await fts.search(query, k * 3)
    fused = rrf_fuse([vector_hits, keyword_hits])[:k]
    if not fused:
        return []
    async with SessionLocal() as db:
        out: list[dict] = []
        for cid in fused:
            c = await db.get(LibraryChunk, cid)
            if c:
                out.append(c.model_dump())
        return out


async def ask(app: Any, query: str) -> AsyncIterator[dict]:
    hits = await recall(query, k=6)
    if not hits:
        yield {"type": "token", "content": "I couldn't find anything relevant in your library — add more files or rephrase."}
        yield {"type": "done"}
        return

    sources = [{"n": i + 1, "title": h["title"], "path": h["doc_path"]} for i, h in enumerate(hits)]
    yield {"type": "sources", "sources": sources}

    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield {"type": "error", "message": "No model provider available."}
        return

    excerpts = "\n\n".join(f"[{i + 1}] {h['title']}\n{h['text'][:CHUNK_CTX]}" for i, h in enumerate(hits))
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=_ASK_SYS),
            ChatMessage(role="user", content=f"QUESTION: {query}\n\nEXCERPTS:\n{excerpts}"),
        ],
        options={"temperature": 0.2},
    )
    async for frame in provider.chat_stream(req):
        if frame.type == "token":
            yield {"type": "token", "content": frame.content}
        elif frame.type == "error":
            yield {"type": "error", "message": frame.message}
            return
    yield {"type": "done"}
