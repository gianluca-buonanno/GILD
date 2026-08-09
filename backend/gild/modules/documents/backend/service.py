"""Unified Documents workspace logic.

Authored docs (CRUD + version snapshots + AI suggest) AND imported files/folders/uploads all feed
ONE searchable index: the ``doc_chunks`` table, the LanceDB "documents" collection, and the
``doc_fts`` FTS5 table. ``recall`` fuses vector + keyword hits (RRF) over that single index and
``ask`` streams a cited answer. Authored docs are (re)embedded in a debounced background task so
autosave stays snappy; imported sources are ingested in the background after upload/add.
"""

from __future__ import annotations

import asyncio
import base64
import re
import shutil
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import orjson
from sqlalchemy import text
from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from gild.config import get_settings
from gild.db.base import utcnow
from gild.db.engine import SessionLocal, engine
from gild.db.settings import get_setting, set_setting
from gild.log import get_logger
from gild.notify import deliver
from gild.paths import BLOBS_DIR
from gild.providers.base import ChatMessage, ChatRequest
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

SUGGEST_SYS_GROUNDED = (
    "You are a precise document editor with access to excerpts from the user's OTHER documents. "
    "Apply the user's instruction to the document, drawing on the provided excerpts where relevant "
    "and citing them inline as [1], [2] matching the numbered excerpts. Return ONLY the full revised "
    "document — no commentary, no preamble, no code fences."
)

SUMMARY_SYS = (
    "Write a clear, faithful summary of the document that captures its main topics, key points, "
    "findings, and purpose. Aim for 3–6 sentences (a short paragraph); be specific and don't omit "
    "important context. Plain prose only — no preamble, no lists, no headings, no code fences."
)


def _summary_input(content: str, budget: int = 14000) -> str:
    """Feed the model a representative slice of the doc — head + tail so long docs keep their
    intro AND conclusion instead of being truncated to just the opening."""
    content = (content or "").strip()
    if len(content) <= budget:
        return content
    head = int(budget * 0.62)
    tail = budget - head - 12
    return f"{content[:head]}\n\n[…]\n\n{content[-tail:]}"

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
        rows = (
            await db.exec(
                select(Document).order_by(Document.pinned.desc(), Document.updated_at.desc())
            )
        ).all()
        return [
            {
                "id": r.id,
                "title": r.title,
                "kind": r.kind,
                "updated_at": r.updated_at,
                "pinned": r.pinned,
                "remind_at": r.remind_at,
                "channel": r.channel,
                "reminded": r.reminded,
            }
            for r in rows
        ]


async def get_document(doc_id: str) -> dict | None:
    async with SessionLocal() as db:
        d = await db.get(Document, doc_id)
        return d.model_dump() if d else None


async def create_document(
    title: str = "Untitled",
    kind: str = "markdown",
    content: str = "",
    pinned: bool = False,
    remind_at: str | None = None,
    channel: str = "browser",
) -> dict:
    async with SessionLocal() as db:
        d = Document(
            title=title, kind=kind, content=content, pinned=pinned, remind_at=remind_at, channel=channel
        )
        db.add(d)
        await db.commit()
        await db.refresh(d)
        out = d.model_dump()
    if content.strip():
        schedule_index(out["id"])
    return out


async def update_document(
    doc_id: str,
    content: str | None = None,
    title: str | None = None,
    pinned: bool | None = None,
    remind_at: str | None = None,
    channel: str | None = None,
    reset_reminder: bool = False,
    note: str = "edit",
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
        if pinned is not None:
            d.pinned = pinned
        if channel is not None:
            d.channel = channel
        if reset_reminder:  # a new/changed reminder time re-arms delivery
            d.remind_at = remind_at
            d.reminded = False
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
    app: Any, doc_id: str, instruction: str, model: str | None = None, use_knowledge: bool = False
) -> AsyncIterator[dict]:
    d = await get_document(doc_id)
    if not d:
        yield {"type": "error", "message": "document not found"}
        return
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield {"type": "error", "message": "No model provider available."}
        return
    model = model or settings.default_model

    grounding = ""
    if use_knowledge:
        # Retrieve from the rest of the workspace (never this doc's own chunks) to write from context.
        # Best-effort: if retrieval fails, fall back to an ungrounded revision rather than aborting.
        try:
            hits = [h for h in await recall(f"{d['title']} {instruction}".strip(), k=8) if h.get("ref_id") != doc_id][:5]
        except Exception as exc:  # noqa: BLE001
            log.warning("suggest grounding recall failed: %s", exc)
            hits = []
        if hits:
            yield {
                "type": "sources",
                "sources": [
                    {"n": i + 1, "title": h["title"], "origin": h["origin"], "ref_id": h["ref_id"]}
                    for i, h in enumerate(hits)
                ],
            }
            excerpts = "\n\n".join(f"[{i + 1}] {h['title']}\n{h['text'][:800]}" for i, h in enumerate(hits))
            grounding = (
                "\n\nRELEVANT EXCERPTS FROM THE USER'S OTHER DOCUMENTS "
                "(draw on these where useful; cite as [n]):\n" + excerpts
            )

    system = SUGGEST_SYS_GROUNDED if grounding else SUGGEST_SYS
    user = f"INSTRUCTION:\n{instruction}\n\nDOCUMENT ({d['kind']}):\n{d['content']}{grounding}"
    req = ChatRequest(
        model=model,
        messages=[
            ChatMessage(role="system", content=system),
            ChatMessage(role="user", content=user),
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


async def related(doc_id: str, k: int = 5) -> list[dict]:
    """Other documents/sources most similar to this one (by hybrid recall), deduped to distinct items."""
    d = await get_document(doc_id)
    if not d or not (d["content"] or "").strip():
        return []
    hits = await recall((d["title"] + " " + d["content"])[:2000], k=k * 4)
    seen: set[str] = set()
    out: list[dict] = []
    for h in hits:
        rid = h["ref_id"]
        if rid == doc_id or rid in seen:
            continue
        seen.add(rid)
        out.append({"ref_id": rid, "origin": h["origin"], "title": h["title"], "path": h.get("path", "")})
        if len(out) >= k:
            break
    return out


# ── knowledge graph (wikilinks) + concept maps ────────────────────────────────
async def graph_data() -> dict:
    """Everything the client needs to build the [[wikilink]] knowledge graph: authored docs carry
    their body (links are parsed client-side); imported sources are included as link targets."""
    async with SessionLocal() as db:
        docs = (await db.exec(select(Document))).all()
        sources = (await db.exec(select(DocSource))).all()
    return {
        "docs": [
            {"id": d.id, "title": d.title, "body": d.content, "kind": d.kind, "pinned": d.pinned}
            for d in docs
        ],
        "sources": [
            {"id": s.id, "title": s.name or s.path, "kind": "source"}
            for s in sources
            if s.status != "error"
        ],
    }


def _map_markdown(title: str, concepts: list[str], links: list[list[str]]) -> str:
    """Serialize a concept map as a markdown doc whose [[wikilinks]] wire it into the graph.
    Concepts that share a title with a real doc auto-connect to it; the rest become concept nodes."""
    seen: list[str] = []
    for c in concepts:
        c = (c or "").strip()
        if c and c not in seen:
            seen.append(c)
    lines = [f"# {title}", "", f"Concept map · {len(seen)} concepts", ""]
    pairs = [(str(a).strip(), str(b).strip()) for a, b in links if str(a).strip() and str(b).strip()]
    if pairs:
        lines.append("## Connections")
        for a, b in pairs:
            lines.append(f"- [[{a}]] → [[{b}]]")
        lines.append("")
    if seen:
        lines.append("## Concepts")
        lines.append(" · ".join(f"[[{c}]]" for c in seen))
        lines.append("")
    return "\n".join(lines)


async def create_concept_map(title: str, concepts: list[str], links: list[list[str]]) -> dict:
    """Persist a mind-map (from Insights/Transform) as a standalone `map` document that also
    participates in the vault graph via its wikilinks."""
    content = _map_markdown(title or "Concept map", concepts or [], links or [])
    return await create_document(title=title or "Concept map", kind="map", content=content)


# ── reminders (folded in from the retired Notes module) ───────────────────────
async def check_reminders(app: Any) -> None:
    """Scheduler tick: fire any due, un-fired reminders on authored documents."""
    now = utcnow()
    async with SessionLocal() as db:
        due = (
            await db.exec(
                select(Document)
                .where(Document.remind_at != None)  # noqa: E711
                .where(Document.reminded == False)  # noqa: E712
            )
        ).all()
        for d in due:
            if d.remind_at and d.remind_at <= now:
                await deliver(app, f"⏰ {d.title}", (d.content or "")[:280], d.channel, source="reminder")
                d.reminded = True
                db.add(d)
        await db.commit()


async def migrate_notes() -> int:
    """One-time fold of the legacy `notes` table into the unified documents store, so old notes
    become searchable/answerable docs with universal wikilinks + reminders. Idempotent via a
    settings flag; the `notes` table is left intact as a backup and indexing is done by backfill."""
    if await get_setting("documents.notes_migrated", False):
        return 0
    try:
        async with engine.connect() as conn:
            exists = (
                await conn.execute(
                    text("SELECT name FROM sqlite_master WHERE type='table' AND name='notes'")
                )
            ).first()
            if not exists:
                await set_setting("documents.notes_migrated", True)
                return 0
            rows = (
                await conn.execute(
                    text(
                        "SELECT id, title, body, pinned, remind_at, channel, reminded, "
                        "created_at, updated_at FROM notes"
                    )
                )
            ).all()
    except Exception as exc:  # noqa: BLE001 — never let migration block startup
        log.warning("notes migration read failed: %s", exc)
        return 0
    migrated = 0
    async with SessionLocal() as db:
        for r in rows:
            m = r._mapping
            if await db.get(Document, m["id"]):
                continue  # already migrated (re-run safety)
            d = Document(
                id=m["id"],
                title=m["title"] or "Untitled note",
                kind="markdown",
                content=m["body"] or "",
                pinned=bool(m["pinned"]),
                remind_at=m["remind_at"],
                channel=m["channel"] or "browser",
                reminded=bool(m["reminded"]),
                created_at=m["created_at"] or utcnow(),
                updated_at=m["updated_at"] or utcnow(),
            )
            db.add(d)
            migrated += 1
        await db.commit()
    await set_setting("documents.notes_migrated", True)
    if migrated:
        log.info("Migrated %d note(s) into the documents workspace.", migrated)
    return migrated


async def summarize_stream(app: Any, doc_id: str) -> AsyncIterator[dict]:
    d = await get_document(doc_id)
    if not d or not (d["content"] or "").strip():
        yield {"type": "token", "content": "Nothing to summarize yet."}
        yield {"type": "done"}
        return
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield {"type": "error", "message": "No model provider available."}
        return
    req = ChatRequest(
        model=settings.default_model,
        messages=[
            ChatMessage(role="system", content=SUMMARY_SYS),
            ChatMessage(role="user", content=_summary_input(d["content"])),
        ],
        options={"temperature": 0.3},
    )
    async for frame in provider.chat_stream(req):
        if frame.type == "token":
            yield {"type": "token", "content": frame.content}
        elif frame.type == "error":
            yield {"type": "error", "message": frame.message}
            return
    yield {"type": "done"}


# ── one-click transforms (flashcards / action items / mind-map) ───────────────
_TRANSFORM = {
    "flashcards": (
        "From the document, create 6–10 study flashcards. Return ONLY a JSON array of "
        '{"q":"question","a":"answer"} objects. No prose, no code fences.'
    ),
    "actions": (
        "Extract the actionable to-do items implied by the document. Return ONLY a JSON array of "
        "short imperative strings. If there are none, return []. No prose, no code fences."
    ),
    "mindmap": (
        "Build a concept map of the document. Return ONLY JSON of the form "
        '{"concepts":["..."],"links":[["conceptA","conceptB"]]} with 6–14 concepts; each link '
        "connects two related concepts by their EXACT concept strings. No prose, no code fences."
    ),
}


def _extract_json(raw: str, want: str) -> Any:
    """Parse a JSON array/object from a possibly-chatty model reply."""
    raw = (raw or "").strip()
    try:
        return orjson.loads(raw)
    except orjson.JSONDecodeError:
        pass
    m = re.search(r"\[.*\]" if want == "array" else r"\{.*\}", raw, re.S)
    if m:
        try:
            return orjson.loads(m.group(0))
        except orjson.JSONDecodeError:
            return None
    return None


async def transform(app: Any, doc_id: str, kind: str) -> dict:
    d = await get_document(doc_id)
    if not d or not (d["content"] or "").strip():
        return {"kind": kind, "error": "Nothing to transform yet."}
    spec = _TRANSFORM.get(kind)
    if not spec:
        return {"kind": kind, "error": "Unknown transform."}
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        return {"kind": kind, "error": "No model provider available."}

    req = ChatRequest(
        model=settings.default_model,
        messages=[ChatMessage(role="system", content=spec), ChatMessage(role="user", content=d["content"][:6000])],
        options={"temperature": 0.2},
    )
    acc: list[str] = []
    async for frame in provider.chat_stream(req):
        if frame.type == "token":
            acc.append(frame.content)
        elif frame.type == "error":
            return {"kind": kind, "error": frame.message}
    raw = "".join(acc)

    if kind == "flashcards":
        parsed = _extract_json(raw, "array")
        if isinstance(parsed, dict):  # models sometimes wrap it, e.g. {"flashcards":[...]}
            parsed = next((v for v in parsed.values() if isinstance(v, list)), [])
        cards: list[dict] = []
        for x in parsed if isinstance(parsed, list) else []:
            if not isinstance(x, dict):
                continue
            q = str(x.get("q") or x.get("question") or x.get("front") or "").strip()
            a = str(x.get("a") or x.get("answer") or x.get("back") or "").strip()
            if q and a:
                cards.append({"q": q, "a": a})
        return {"kind": "flashcards", "cards": cards}

    if kind == "actions":
        arr = _extract_json(raw, "array")
        items = [str(x).strip() for x in (arr if isinstance(arr, list) else []) if str(x).strip()]
        return {"kind": "actions", "items": items}

    # mindmap
    obj = _extract_json(raw, "object")
    if not isinstance(obj, dict):
        obj = {}
    by_lower: dict[str, str] = {}
    nodes: list[dict] = []
    for c in obj.get("concepts") or []:
        label = str(c).strip()
        if label and label.lower() not in by_lower:
            by_lower[label.lower()] = label
            nodes.append({"id": label, "label": label})
    edges: list[dict] = []
    seen_edges: set[tuple[str, str]] = set()
    for pair in obj.get("links") or []:
        if isinstance(pair, list) and len(pair) == 2:
            a, b = str(pair[0]).strip().lower(), str(pair[1]).strip().lower()
            if a in by_lower and b in by_lower and a != b and (a, b) not in seen_edges and (b, a) not in seen_edges:
                seen_edges.add((a, b))
                edges.append({"from": by_lower[a], "to": by_lower[b]})
    return {"kind": "mindmap", "nodes": nodes, "edges": edges}


async def source_blob(source_id: str) -> tuple[str, str] | None:
    """Return (blob_path, filename) for an uploaded source, if its blob is present under BLOBS_DIR."""
    async with SessionLocal() as db:
        src = await db.get(DocSource, source_id)
    if not src or not src.blob_path:
        return None
    p = Path(src.blob_path)
    try:
        if p.is_file() and p.resolve().is_relative_to(BLOBS_DIR.resolve()):
            return str(p), src.name or p.name
    except OSError:
        return None
    return None


def _stitch(chunks: list[str]) -> str:
    """Reassemble overlapping chunks into readable text (drops the repeated seam of ~OVERLAP chars)."""
    out = ""
    for ch in chunks:
        if not out:
            out = ch
            continue
        maxo = min(len(out), len(ch), ingest.OVERLAP + 80)
        k = 0
        for cand in range(maxo, 0, -1):
            if out[-cand:] == ch[:cand]:
                k = cand
                break
        out += ch[k:]
    return out


async def source_text(source_id: str, limit: int = 120_000) -> str:
    """The extracted text of an imported source, for on-screen preview. Prefers a clean re-extraction
    from the original file; falls back to the stored (OCR / chunked) text."""
    async with SessionLocal() as db:
        src = await db.get(DocSource, source_id)
    if not src:
        return ""
    path = Path(src.blob_path or src.path or "")
    if path.is_file():
        text = await run_in_threadpool(ingest.extract_text, path)
        if text.strip():
            return text[:limit]
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(DocChunk)
                .where(DocChunk.origin == "imported", DocChunk.ref_id == source_id)
                .order_by(DocChunk.path, DocChunk.ordinal)
            )
        ).all()
    if not rows:
        return ""
    if len({r.path for r in rows}) <= 1:
        return _stitch([r.text for r in rows])[:limit]
    parts: list[str] = []  # a folder of many files → group with headers
    cur = None
    for r in rows:
        if r.path != cur:
            cur = r.path
            parts.append(f"\n\n=== {r.title} ===\n")
        parts.append(r.text)
    return "".join(parts)[:limit].strip()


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
    """Workspace imports. Chat-scoped uploads ("Save to Workspace" off) are deliberately absent."""
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(DocSource).where(DocSource.scope == "").order_by(DocSource.created_at.desc())
            )
        ).all()
        return [r.model_dump() for r in rows]


async def private_source_ids() -> set[str]:
    """Sources that must not surface in Workspace search / Ask — chat-scoped uploads."""
    async with SessionLocal() as db:
        rows = (await db.exec(select(DocSource.id).where(DocSource.scope != ""))).all()
    return set(rows)


async def add_source_path(app: Any, path_str: str) -> dict:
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
    _spawn(_ingest_source(app, sid, p))
    return {"id": sid, "name": p.name, "status": "indexing"}


async def add_uploaded_files(app: Any, files: list[Any], scope: str = "") -> list[dict]:
    """Stream each uploaded file to BLOBS_DIR (bounded memory + per-file cap), then ingest.

    ``scope="chat"`` marks the source session-private: indexed and answerable inside the chat that
    uploaded it, but kept out of the Workspace list and out of global recall.
    """
    out: list[dict] = []
    for f in files:
        safe = Path(getattr(f, "filename", None) or "upload").name or "upload"
        async with SessionLocal() as db:
            src = DocSource(name=safe, kind="upload", status="indexing", scope=scope)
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
            out.append({"id": sid, "name": safe, "status": "error", "note": rejected})
            continue

        async with SessionLocal() as db:
            src = await db.get(DocSource, sid)
            if src:
                src.path = str(dest)
                src.blob_path = str(dest)
                db.add(src)
                await db.commit()
        _spawn(_ingest_source(app, sid, dest))
        out.append({"id": sid, "name": safe, "status": "indexing"})
    return out


async def _ocr_file(app: Any, path: Path) -> str:
    """OCR one image file with the local vision model (also describes text-free images)."""
    try:
        from gild.modules.vision.backend import service as vision

        data = await run_in_threadpool(path.read_bytes)
        return await vision.ocr_image(app, base64.b64encode(data).decode(), describe_fallback=True)
    except Exception as exc:  # noqa: BLE001
        log.warning("image OCR failed for %s: %s", path.name, exc)
        return ""


async def _ocr_pdf(app: Any, path: Path) -> str:
    """OCR a scanned PDF: render its pages and read each with the local vision model."""
    try:
        from gild.modules.vision.backend import service as vision

        pages = await run_in_threadpool(ingest.render_pdf_pages, path)
        parts: list[str] = []
        for i, png in enumerate(pages, 1):
            txt = await vision.ocr_image(app, base64.b64encode(png).decode(), describe_fallback=False)
            if txt:
                parts.append(f"[Page {i}]\n{txt}")
        return "\n\n".join(parts)
    except Exception as exc:  # noqa: BLE001
        log.warning("pdf OCR failed for %s: %s", path.name, exc)
        return ""


async def _ingest_source(app: Any, source_id: str, root: Path) -> None:
    try:
        files = await run_in_threadpool(ingest.walk_files, root)
        total_chunks = 0
        ocr_used = False  # whether any file needed the local vision model (image / scanned PDF)
        for f in files:
            text = await run_in_threadpool(ingest.extract_text, f)
            if ingest.is_image(f):
                ocr_used = True
                text = await _ocr_file(app, f)
            elif f.suffix.lower() in ingest.PDF_EXTS and not (text or "").strip():
                ocr_used = True
                text = await _ocr_pdf(app, f)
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
                if not files:
                    src.note = "no supported file types found here"
                elif total_chunks == 0:
                    src.note = (
                        "couldn't read it — install a local vision model (Get Models) to OCR scanned files & images"
                        if ocr_used
                        else "no readable text found (empty or unsupported content?)"
                    )
                elif ocr_used:
                    src.note = "read with the local vision model (OCR)"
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
    # Over-fetch, then drop chat-private chunks — a session-only upload is indexed in the same
    # collection but must never answer a Workspace question.
    private = await private_source_ids()
    fused = await fused_ids(_store, COLLECTION, _fts, query, k * 2 if private else k)
    if not fused:
        return []
    async with SessionLocal() as db:
        rows = (await db.exec(select(DocChunk).where(DocChunk.id.in_(fused)))).all()
    by_id = {r.id: r for r in rows}
    hits = [by_id[cid] for cid in fused if cid in by_id]  # preserve RRF ranking
    if private:
        hits = [h for h in hits if h.ref_id not in private]
    return [h.model_dump() for h in hits[:k]]


async def fused_chunk_ids(query: str, k: int, over: int = 3) -> list[str]:
    """Hybrid top-k chunk ids over the shared index, unfiltered.

    For callers that scope results themselves (chat attachments restrict to their own sources)
    and therefore must not go through ``recall``'s workspace-privacy filter.
    """
    return await fused_ids(_store, COLLECTION, _fts, query, k, over)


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
