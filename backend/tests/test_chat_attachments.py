"""Chat file attachments: scoped retrieval, whole-file inlining, and workspace privacy."""

from __future__ import annotations

from gild.db.engine import SessionLocal
from gild.db.migrate import init_db
from gild.modules.chat.backend import attachments
from gild.modules.chat.backend import service as chat_service
from gild.modules.chat.backend.models import ChatAttachment
from gild.modules.documents.backend import service as docs
from gild.modules.documents.backend.models import DocChunk, DocSource


async def _fake_source(name: str, texts: list[str], scope: str = "") -> str:
    """A DocSource with pre-made chunks — stands in for the real ingest, which needs a model."""
    async with SessionLocal() as db:
        src = DocSource(name=name, kind="upload", status="ready", scope=scope, chunk_count=len(texts))
        db.add(src)
        await db.commit()
        await db.refresh(src)
        sid = src.id
        for i, t in enumerate(texts):
            db.add(DocChunk(origin="imported", ref_id=sid, title=name, ordinal=i, text=t))
        await db.commit()
    return sid


async def _attach(session_id: str, source_id: str, name: str, saved: bool) -> str:
    async with SessionLocal() as db:
        row = ChatAttachment(session_id=session_id, source_id=source_id, name=name, saved=saved)
        db.add(row)
        await db.commit()
        await db.refresh(row)
        return row.id


async def test_small_attachment_is_inlined_whole():
    """A short file must arrive complete — seeing 2 of its 4 chunks is worse than seeing all of it."""
    await init_db()
    sess = await chat_service.create_session()
    sid = await _fake_source("memo.docx", ["Section one.", "Section two.", "Section three."])
    await _attach(sess["id"], sid, "memo.docx", saved=True)

    block, cites = await attachments.context_for(sess["id"], "what does section two say")
    assert "Section one." in block and "Section three." in block
    assert len(cites) == 3
    assert all(c["title"] == "memo.docx" for c in cites)

    await chat_service.delete_session(sess["id"])


async def test_retrieval_never_leaves_the_attached_files(monkeypatch):
    """A large attachment goes through the hybrid index — but a hit outside the chat's own files
    must be dropped, not ranked."""
    await init_db()
    sess = await chat_service.create_session()
    big = await _fake_source("report.pdf", ["mine " + "x" * 3000, "mine " + "y" * 3000, "mine tail"])
    other = await _fake_source("someone-elses.pdf", ["z" * 3000])
    await _attach(sess["id"], big, "report.pdf", saved=True)

    async with SessionLocal() as db:
        foreign = (await db.exec(DocChunk.__table__.select().where(DocChunk.ref_id == other))).all()
    foreign_ids = [r.id for r in foreign]

    async def fused(query, k, over=3):
        return [*foreign_ids, *[]]  # the index returns ONLY out-of-scope hits

    monkeypatch.setattr(docs, "fused_chunk_ids", fused)

    block, cites = await attachments.context_for(sess["id"], "summarise this")
    assert block, "expected the top-up path to still supply context"
    assert all(c["source_id"] == big for c in cites), "out-of-scope chunks leaked into the answer"
    assert "z" * 100 not in block

    await chat_service.delete_session(sess["id"])
    await docs.delete_source(other)


async def test_unsaved_attachment_is_private_and_dies_with_the_chat():
    await init_db()
    sess = await chat_service.create_session()
    private = await _fake_source("secret.txt", ["private contents"], scope="chat")
    await _attach(sess["id"], private, "secret.txt", saved=False)

    # Hidden from the Workspace list and from the global privacy filter.
    assert all(s["id"] != private for s in await docs.list_sources())
    assert private in await docs.private_source_ids()

    # …but answerable inside its own chat.
    block, _ = await attachments.context_for(sess["id"], "what is in the file")
    assert "private contents" in block

    await chat_service.delete_session(sess["id"])
    async with SessionLocal() as db:
        assert await db.get(DocSource, private) is None, "a chat-private upload must not outlive its chat"


async def test_saved_attachment_survives_its_chat():
    await init_db()
    sess = await chat_service.create_session()
    kept = await _fake_source("keep.md", ["keep me"])
    await _attach(sess["id"], kept, "keep.md", saved=True)

    await chat_service.delete_session(sess["id"])
    async with SessionLocal() as db:
        assert await db.get(DocSource, kept) is not None
    assert any(s["id"] == kept for s in await docs.list_sources())

    await docs.delete_source(kept)


async def test_save_toggle_moves_a_file_in_and_out_of_the_workspace():
    """The Workspace/chat-only choice is retroactive — flipping it re-scopes the live source."""
    await init_db()
    sess = await chat_service.create_session()
    sid = await _fake_source("draft.docx", ["a draft"])
    aid = await _attach(sess["id"], sid, "draft.docx", saved=True)
    assert any(s["id"] == sid for s in await docs.list_sources())

    await attachments.set_saved(aid, False)
    assert all(s["id"] != sid for s in await docs.list_sources())
    assert sid in await docs.private_source_ids()

    await attachments.set_saved(aid, True)
    assert any(s["id"] == sid for s in await docs.list_sources())
    assert sid not in await docs.private_source_ids()

    await chat_service.delete_session(sess["id"])
    async with SessionLocal() as db:
        assert await db.get(DocSource, sid) is not None  # flipped back to saved → survives
    await docs.delete_source(sid)


async def test_detach_reports_a_missing_source():
    """A file deleted from the Workspace leaves a dangling attachment — say so, don't answer blind."""
    await init_db()
    sess = await chat_service.create_session()
    gone = await _fake_source("gone.md", ["bye"])
    await _attach(sess["id"], gone, "gone.md", saved=True)
    await docs.delete_source(gone)

    listed = await attachments.list_for_session(sess["id"])
    assert listed and listed[0]["status"] == "missing"

    await chat_service.delete_session(sess["id"])
