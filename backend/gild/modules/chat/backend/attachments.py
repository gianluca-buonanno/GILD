"""Files attached to a chat.

Nothing here re-implements ingestion: an attachment IS a ``DocSource`` produced by the Documents
module's upload path, which already extracts PDF / Office / OpenDocument / EPUB / HTML / text +
code, OCRs images and scanned PDFs with the local vision model, chunks, embeds and FTS-indexes it.
This module only

* records which sources are attached to which chat session,
* honours the per-import "Save to Workspace" choice (off ⇒ the source is chat-private and dies
  with the chat), and
* builds the **scoped** context block for a question — retrieval restricted to the attached
  files, never the whole workspace.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import select

from gild.db.engine import SessionLocal
from gild.log import get_logger
from gild.modules.documents.backend import service as docs
from gild.modules.documents.backend.models import DocChunk, DocSource

from .models import ChatAttachment

log = get_logger("gild.chat.attachments")

# A source whose whole extracted text fits in this budget is injected verbatim rather than
# retrieved — for a short letter or memo, seeing 2 of its 4 chunks is strictly worse than seeing
# all of it, and "summarise this document" needs the whole thing.
INLINE_CHARS = 6000
SCOPED_K = 8  # chunks retrieved per question from the large attachments
CHUNK_CTX = docs.CHUNK_CTX
CONTEXT_BUDGET = 24000  # hard ceiling on the injected block, so a big PDF can't evict the chat

_ATTACH_SYS = (
    "The user has attached files to this conversation and their contents are provided below as "
    "numbered excerpts. Answer from those excerpts whenever the question relates to the files, "
    "and cite them inline as [1], [2] matching the numbering. If the files don't contain the "
    "answer, say so plainly rather than inventing it — you may still answer from your own "
    "knowledge, but make clear which part came from the files."
)


async def _sources(ids: list[str]) -> dict[str, DocSource]:
    if not ids:
        return {}
    async with SessionLocal() as db:
        rows = (await db.exec(select(DocSource).where(DocSource.id.in_(ids)))).all()
    return {r.id: r for r in rows}


async def list_for_session(session_id: str) -> list[dict]:
    """Attachments of a chat, each carrying the live ingestion status of its source."""
    if not session_id:
        return []
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(ChatAttachment)
                .where(ChatAttachment.session_id == session_id)
                .order_by(ChatAttachment.created_at)
            )
        ).all()
    srcs = await _sources([r.source_id for r in rows])
    out: list[dict] = []
    for r in rows:
        src = srcs.get(r.source_id)
        # A source deleted from the Workspace leaves its attachment dangling — report it rather
        # than silently answering from nothing.
        status = src.status if src else "missing"
        out.append(
            {
                "id": r.id,
                "source_id": r.source_id,
                "name": r.name,
                "size": r.size,
                "saved": r.saved,
                "status": status,
                "note": (src.note if src else "This file is no longer in the workspace."),
                "chunks": src.chunk_count if src else 0,
            }
        )
    return out


async def attach(app: Any, session_id: str, files: list[Any], saved: bool = True) -> list[dict]:
    """Ingest uploaded files and attach them to a chat. ``saved`` keeps them in the Workspace."""
    results = await docs.add_uploaded_files(app, files, scope="" if saved else "chat")
    async with SessionLocal() as db:
        # add_uploaded_files emits exactly one result per input file, in order — zip rather than
        # match on filename, which collides when two uploads share a name.
        for r, f in zip(results, files):
            db.add(
                ChatAttachment(
                    session_id=session_id,
                    source_id=r["id"],
                    name=r["name"],
                    size=int(getattr(f, "size", 0) or 0),
                    saved=saved,
                )
            )
        await db.commit()
    return await list_for_session(session_id)


async def set_saved(attachment_id: str, saved: bool) -> dict | None:
    """Move an already-attached file between the Workspace and this chat.

    Retroactive on purpose: the decision is easier to make once you can see the file in the chat
    than at the moment you drop it in.
    """
    async with SessionLocal() as db:
        row = await db.get(ChatAttachment, attachment_id)
        if not row:
            return None
        row.saved = saved
        db.add(row)
        src = await db.get(DocSource, row.source_id)
        if src:
            src.scope = "" if saved else "chat"
            db.add(src)
        await db.commit()
        return {"id": row.id, "saved": row.saved}


async def detach(attachment_id: str) -> None:
    """Remove one attachment. A chat-private source is deleted outright; a saved one stays in the
    Workspace and only loses its link to this chat."""
    async with SessionLocal() as db:
        row = await db.get(ChatAttachment, attachment_id)
        if not row:
            return
        source_id, saved = row.source_id, row.saved
        await db.delete(row)
        await db.commit()
    if not saved:
        await docs.delete_source(source_id)


async def clear_session(session_id: str) -> None:
    """Drop every attachment of a chat — called when the chat itself is deleted."""
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(ChatAttachment).where(ChatAttachment.session_id == session_id))
        ).all()
        orphans = [r.source_id for r in rows if not r.saved]
        for r in rows:
            await db.delete(r)
        await db.commit()
    for sid in orphans:
        try:
            await docs.delete_source(sid)
        except Exception as exc:  # noqa: BLE001 — cleanup must never block deleting the chat
            log.warning("failed to delete chat-private source %s: %s", sid, exc)


async def _scoped_chunks(query: str, ref_ids: list[str]) -> list[DocChunk]:
    """Rank chunks that belong to the attached sources ONLY.

    Small sources are returned whole (see INLINE_CHARS). Larger ones go through the same hybrid
    index everything else uses — over-fetched, then filtered down to the attached sources, with an
    ordinal-ordered top-up so a question that matches nothing still sees the start of the file.
    """
    if not ref_ids:
        return []
    async with SessionLocal() as db:
        rows = (
            await db.exec(
                select(DocChunk)
                .where(DocChunk.origin == "imported", DocChunk.ref_id.in_(ref_ids))
                .order_by(DocChunk.ref_id, DocChunk.ordinal)
            )
        ).all()
    if not rows:
        return []

    by_ref: dict[str, list[DocChunk]] = {}
    for c in rows:
        by_ref.setdefault(c.ref_id, []).append(c)

    inline: list[DocChunk] = []
    large: dict[str, list[DocChunk]] = {}
    for ref, chunks in by_ref.items():
        if sum(len(c.text or "") for c in chunks) <= INLINE_CHARS:
            inline.extend(chunks)
        else:
            large[ref] = chunks

    if not large:
        return inline

    # Only chunks from `large` can ever enter `ranked` — the fused ids are looked up in a map
    # built solely from the attached sources, so out-of-scope hits are dropped, not scored.
    by_id = {c.id: c for cs in large.values() for c in cs}
    ranked: list[DocChunk] = []
    if query.strip():
        try:
            fused = await docs.fused_chunk_ids(query, SCOPED_K, over=12)
            ranked = [by_id[cid] for cid in fused if cid in by_id][:SCOPED_K]
        except Exception as exc:  # noqa: BLE001 — retrieval is an optimisation, not a gate
            log.warning("scoped retrieval failed, falling back to leading chunks: %s", exc)

    if len(ranked) < SCOPED_K:  # top up in document order so the file's opening is always present
        seen = {c.id for c in ranked}
        for chunks in large.values():
            for c in chunks:
                if len(ranked) >= SCOPED_K:
                    break
                if c.id not in seen:
                    seen.add(c.id)
                    ranked.append(c)
    return [*inline, *ranked]


async def context_for(session_id: str, query: str) -> tuple[str, list[dict]]:
    """The system block + citation list for a question asked against a chat's attachments.

    Returns ("", []) when the chat has no usable attachments, so the caller can skip cleanly.
    """
    if not session_id:
        return "", []
    async with SessionLocal() as db:
        rows = (
            await db.exec(select(ChatAttachment).where(ChatAttachment.session_id == session_id))
        ).all()
    if not rows:
        return "", []
    srcs = await _sources([r.source_id for r in rows])
    ref_ids = [r.source_id for r in rows if (srcs.get(r.source_id) or None) is not None]
    chunks = await _scoped_chunks(query, ref_ids)
    if not chunks:
        return "", []

    names = {r.source_id: r.name for r in rows}
    parts: list[str] = []
    cites: list[dict] = []
    used = 0
    for i, c in enumerate(chunks, 1):
        text = (c.text or "")[:CHUNK_CTX]
        if used + len(text) > CONTEXT_BUDGET:
            break
        used += len(text)
        title = names.get(c.ref_id) or c.title or "attachment"
        parts.append(f"[{i}] {title}\n{text}")
        cites.append({"n": i, "title": title, "source_id": c.ref_id, "chunk_id": c.id})
    if not parts:
        return "", []
    return f"{_ATTACH_SYS}\n\nATTACHED FILE EXCERPTS:\n" + "\n\n".join(parts), cites
