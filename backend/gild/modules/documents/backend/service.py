"""Unified Documents workspace logic.

Authored docs (CRUD + version snapshots + AI suggest) AND imported files/folders/uploads all feed
ONE searchable index: the ``doc_chunks`` table, the LanceDB "documents" collection, and the
``doc_fts`` FTS5 table. ``recall`` fuses vector + keyword hits (RRF) over that single index and
``ask`` streams a cited answer. Authored docs are (re)embedded in a debounced background task so
autosave stays snappy; imported sources are ingested in the background after upload/add.
"""

from __future__ import annotations

import asyncio
import shutil
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal
from gild.log import get_logger
from gild.paths import BLOBS_DIR
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame
from gild.vector import embed as embedder
from gild.vector.fts import FtsIndex
from gild.vector.hybrid import fused_ids
from gild.vector.store import LanceStore

from . import ingest
from .models import DocChunk, DocSource, Document, DocumentVersion

settings = get_settings()
log = get_logger("gild.documents")

_store = LanceStore()
_fts = FtsIndex("doc_fts")
COLLECTION = "documents"
CHUNK_CTX = 1100  # max chars per excerpt fed to the model
_REEMBED_DEBOUNCE = 4.0  # seconds of quiet after an edit before re-embedding an authored doc
_UPLOAD_CAP = ingest.MAX_FILE_BYTES  # per-file byte cap for uploads (streamed, checked mid-write)

SUGGEST_SYS = (
    "You are a precise document editor. Apply the user's instruction to the document. "
    "Return ONLY the full revised document — no commentary, no preamble, no code fences."
)

_ASK_SYS = (
    "You answer using ONLY the user's provided document excerpts. Cite sources inline as [1], [2] "
    "matching the numbered excerpts. If the answer isn't in the excerpts, say so plainly — do not "
    "invent. Be concise and accurate. End with a '## Sources' list mapping each number to its title."
)

# Fire-and-forget background tasks (ingestion) — keep refs so they aren't GC'd mid-flight.
_bg: set[asyncio.Task] = set()
# Per-doc debounced re-embed tasks, so rapid autosaves coalesce into one embed.
_pending_index: dict[str, asyncio.Task] = {}


def _spawn(coro) -> None:
    t = asyncio.create_task(coro)
    _bg.add(t)
    t.add_done_callback(_bg.discard)


# ── shared index helpers ──────────────────────────────────────────────────────
async def _embed_and_index(rows: list[tuple[str, str]]) -> None:
    """rows: [(chunk_id, text)] → embed + upsert to the vector store + FTS."""
    if not rows:
        return
    vectors = await run_in_threadpool(embedder.embed, [t for _, t in rows])
    payload = [{"id": cid, "text": t, "vector": vectors[i]} for i, (cid, t) in enumerate(rows)]
    await run_in_threadpool(_store.upsert, COLLECTION, payload, embedder.DIM)
    await _fts.index_many(rows)


async def _drop_chunks(ids: list[str]) -> None:
    if not ids:
        return
    await run_in_threadpool(_store.delete, COLLECTION, ids)
    await _fts.remove_many(ids)


# ── authored documents (CRUD + versions + AI suggest) ─────────────────────────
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
        out = d.model_dump()
    if content.strip():
        schedule_index(out["id"])
    return out


async def update_document(
    doc_id: str, content: str | None = None, title: str | None = None, note: str = "edit"
) -> dict | None:
    changed = False
    async with SessionLocal() as db:
        d = await db.get(Document, doc_id)
        if not d:
            return None
        if content is not None and content != d.content:
            db.add(DocumentVersion(document_id=doc_id, content=d.content, note=note))
            d.content = content
            changed = True
        if title is not None:
            d.title = title
        d.updated_at = utcnow()
        db.add(d)
        await db.commit()
        await db.refresh(d)
        out = d.model_dump()
    if changed:
        schedule_index(doc_id)
    return out


async def delete_document(doc_id: str) -> None:
    t = _pending_index.pop(doc_id, None)
    if t and not t.done():
        t.cancel()
    async with SessionLocal() as db:
        versions = (
            await db.exec(select(DocumentVersion).where(DocumentVersion.document_id == doc_id))
        ).all()
        for v in versions:
            await db.delete(v)
        chunks = (
            await db.exec(
                select(DocChunk).where(DocChunk.origin == "authored", DocChunk.ref_id == doc_id)
            )
        ).all()
        chunk_ids = [c.id for c in chunks]
        for c in chunks:
            await db.delete(c)
        d = await db.get(Document, doc_id)
        if d:
            await db.delete(d)
        await db.commit()
    await _drop_chunks(chunk_ids)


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
        out = d.model_dump()
    schedule_index(doc_id)
    return out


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


# ── authored-doc indexing (debounced) ─────────────────────────────────────────
def schedule_index(doc_id: str) -> None:
    """Coalesce rapid autosaves: (re)schedule a single re-embed of this doc after a quiet period."""
    old = _pending_index.get(doc_id)
    if old and not old.done():
        old.cancel()
    _pending_index[doc_id] = asyncio.create_task(_debounced_reindex(doc_id))


async def _debounced_reindex(doc_id: str) -> None:
    try:
        await asyncio.sleep(_REEMBED_DEBOUNCE)
        await _reindex_authored(doc_id)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001
        log.warning("authored reindex failed for %s: %s", doc_id, exc)
    finally:
        if _pending_index.get(doc_id) is asyncio.current_task():
            _pending_index.pop(doc_id, None)


# Serialize reindexing per doc so an edit-debounce and the startup backfill can't double-index
# the same doc into duplicate chunk sets.
_reindex_locks: dict[str, asyncio.Lock] = {}


def _doc_lock(doc_id: str) -> asyncio.Lock:
    lock = _reindex_locks.get(doc_id)
    if lock is None:
        lock = asyncio.Lock()
        _reindex_locks[doc_id] = lock
    return lock


async def _reindex_authored(doc_id: str) -> None:
    """Re-chunk + re-embed an authored doc. Serialized per doc; the OLD chunks stay searchable
    until the NEW ones are indexed (no vanish window), then the old ones are retired."""
    async with _doc_lock(doc_id):
        async with SessionLocal() as db:
            doc = await db.get(Document, doc_id)
            title = doc.title if doc else ""
            content = doc.content if doc else ""
            old_ids = list(
                (
                    await db.exec(
                        select(DocChunk.id).where(
                            DocChunk.origin == "authored", DocChunk.ref_id == doc_id
                        )
                    )
                ).all()
            )
        # Index the NEW chunks first — the doc stays findable via its old chunks meanwhile.
        pieces = ingest.chunk_text(content) if content.strip() else []
        rows: list[tuple[str, str]] = []
        if pieces:
            async with SessionLocal() as db:
                for i, ch in enumerate(pieces):
                    c = DocChunk(origin="authored", ref_id=doc_id, title=title, path="", ordinal=i, text=ch)
                    db.add(c)
                    rows.append((c.id, ch))
                await db.commit()
            await _embed_and_index(rows)
        # Retire the old chunks (DB rows + vector + FTS).
        if old_ids:
            async with SessionLocal() as db:
                for cid in old_ids:
                    obj = await db.get(DocChunk, cid)
                    if obj:
                        await db.delete(obj)
                await db.commit()
            await _drop_chunks(old_ids)


async def backfill_authored() -> None:
    """One-time: index any authored docs that have no chunks yet (pre-existing docs)."""
    try:
        async with SessionLocal() as db:
            doc_ids = [d.id for d in (await db.exec(select(Document))).all()]
        for doc_id in doc_ids:
            async with SessionLocal() as db:
                has = (
                    await db.exec(
                        select(DocChunk.id)
                        .where(DocChunk.origin == "authored", DocChunk.ref_id == doc_id)
                        .limit(1)
                    )
                ).first()
            if not has:
                await _reindex_authored(doc_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("authored backfill failed: %s", exc)


# ── imported sources (files / folders / uploads) ──────────────────────────────
async def list_sources() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(DocSource).order_by(DocSource.created_at.desc()))).all()
        return [r.model_dump() for r in rows]


async def add_source_path(path_str: str) -> dict:
    """Index a local file or folder by path (ingestion runs in the background)."""
    p = Path((path_str or "").strip().strip('"'))
    if not p.exists():
        raise FileNotFoundError(f"Path not found: {p}")
    async with SessionLocal() as db:
        src = DocSource(name=p.name, path=str(p), kind="file" if p.is_file() else "folder", status="indexing")
        db.add(src)
        await db.commit()
        await db.refresh(src)
        sid = src.id
    _spawn(_ingest_source(sid, p))
    return {"id": sid, "name": p.name, "status": "indexing"}


async def add_uploaded_files(files: list[Any]) -> list[dict]:
    """Stream each uploaded file to BLOBS_DIR (bounded memory + per-file cap), then ingest."""
    out: list[dict] = []
    for f in files:
        safe = Path(getattr(f, "filename", None) or "upload").name or "upload"
        async with SessionLocal() as db:
            src = DocSource(name=safe, kind="upload", status="indexing")
            db.add(src)
            await db.commit()
            await db.refresh(src)
            sid = src.id
        dest = BLOBS_DIR / sid / safe
        dest.parent.mkdir(parents=True, exist_ok=True)

        size = 0
        rejected = ""
        try:
            with open(dest, "wb") as w:
                while True:
                    chunk = await f.read(1 << 16)  # 64 KiB — bounds peak memory per file
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > _UPLOAD_CAP:
                        rejected = f"file exceeds the {_UPLOAD_CAP // 1_000_000} MB limit"
                        break
                    w.write(chunk)
        except Exception as exc:  # noqa: BLE001
            rejected = str(exc)[:200]

        if rejected:
            await run_in_threadpool(shutil.rmtree, str(dest.parent), True)  # ignore_errors=True
            async with SessionLocal() as db:
                s = await db.get(DocSource, sid)
                if s:
                    s.status = "error"
                    s.note = rejected
                    db.add(s)
                    await db.commit()
            out.append({"id": sid, "name": safe, "status": "error"})
            continue

        async with SessionLocal() as db:
            src = await db.get(DocSource, sid)
            if src:
                src.path = str(dest)
                src.blob_path = str(dest)
                db.add(src)
                await db.commit()
        _spawn(_ingest_source(sid, dest))
        out.append({"id": sid, "name": safe, "status": "indexing"})
    return out


async def _ingest_source(source_id: str, root: Path) -> None:
    try:
        files = await run_in_threadpool(ingest.walk_files, root)
        total_chunks = 0
        for f in files:
            text = await run_in_threadpool(ingest.extract_text, f)
            pieces = ingest.chunk_text(text)
            if not pieces:
                continue
            rows: list[tuple[str, str]] = []
            async with SessionLocal() as db:
                for i, ch in enumerate(pieces):
                    c = DocChunk(origin="imported", ref_id=source_id, title=f.name, path=str(f), ordinal=i, text=ch)
                    db.add(c)
                    rows.append((c.id, ch))
                await db.commit()
            await _embed_and_index(rows)
            total_chunks += len(pieces)
        async with SessionLocal() as db:
            src = await db.get(DocSource, source_id)
            if src:
                src.status = "ready"
                src.file_count = len(files)
                src.chunk_count = total_chunks
                db.add(src)
                await db.commit()
    except Exception as exc:  # noqa: BLE001
        log.warning("ingest failed for source %s: %s", source_id, exc)
        async with SessionLocal() as db:
            src = await db.get(DocSource, source_id)
            if src:
                src.status = "error"
                src.note = str(exc)[:300]
                db.add(src)
                await db.commit()


async def delete_source(source_id: str) -> None:
    blob_dir: Path | None = None
    async with SessionLocal() as db:
        chunks = (
            await db.exec(
                select(DocChunk).where(DocChunk.origin == "imported", DocChunk.ref_id == source_id)
            )
        ).all()
        ids = [c.id for c in chunks]
        for c in chunks:
            await db.delete(c)
        src = await db.get(DocSource, source_id)
        if src:
            if src.blob_path:
                blob_dir = Path(src.blob_path).parent
            await db.delete(src)
        await db.commit()
    await _drop_chunks(ids)
    if blob_dir and blob_dir.parent == BLOBS_DIR:
        await run_in_threadpool(shutil.rmtree, str(blob_dir), True)  # ignore_errors=True


# ── unified retrieval ─────────────────────────────────────────────────────────
async def recall(query: str, k: int = 6) -> list[dict]:
    fused = await fused_ids(_store, COLLECTION, _fts, query, k)
    if not fused:
        return []
    async with SessionLocal() as db:
        rows = (await db.exec(select(DocChunk).where(DocChunk.id.in_(fused)))).all()
    by_id = {r.id: r for r in rows}
    return [by_id[cid].model_dump() for cid in fused if cid in by_id]  # preserve RRF ranking


async def search(query: str, k: int = 20) -> list[dict]:
    """Hybrid search shaped for the UI results list."""
    hits = await recall(query, k)
    return [
        {
            "chunk_id": h["id"],
            "origin": h["origin"],
            "ref_id": h["ref_id"],
            "title": h["title"],
            "path": h["path"],
            "ordinal": h["ordinal"],
            "snippet": (h["text"] or "")[:280],
        }
        for h in hits
    ]


async def ask(app: Any, query: str) -> AsyncIterator[dict]:
    hits = await recall(query, k=6)
    if not hits:
        yield {"type": "token", "content": "I couldn't find anything relevant in your documents — add files or rephrase."}
        yield {"type": "done"}
        return

    sources = [
        {
            "n": i + 1, "title": h["title"], "origin": h["origin"], "ref_id": h["ref_id"],
            "path": h["path"], "excerpt": (h["text"] or "")[:240],
        }
        for i, h in enumerate(hits)
    ]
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
