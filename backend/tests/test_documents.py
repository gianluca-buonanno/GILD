"""Documents workspace: versioning/revert, chunking, file discovery, and the cited-ask flow."""

from __future__ import annotations

import types
from pathlib import Path

from gild.db.migrate import init_db
from gild.modules.documents.backend import ingest, service
from gild.streaming.schema import TokenFrame


async def test_document_versioning_and_revert(monkeypatch):
    # Neutralize the background re-embed so this stays a pure CRUD test (no fastembed/LanceDB).
    monkeypatch.setattr(service, "schedule_index", lambda *_a, **_k: None)
    await init_db()

    d = await service.create_document("Notes", "markdown", "hello")
    assert d["content"] == "hello"

    d2 = await service.update_document(d["id"], content="hello world")
    assert d2["content"] == "hello world"

    versions = await service.list_versions(d["id"])
    assert len(versions) == 1  # the prior "hello" was snapshotted

    reverted = await service.revert_document(d["id"], versions[0]["id"])
    assert reverted["content"] == "hello"

    await service.delete_document(d["id"])
    assert await service.get_document(d["id"]) is None
    assert await service.list_versions(d["id"]) == []


def test_chunk_text_overlaps():
    chunks = ingest.chunk_text("x" * 3000, size=1000, overlap=200)
    assert len(chunks) >= 3
    assert all(len(c) <= 1000 for c in chunks)


def test_chunk_text_empty():
    assert ingest.chunk_text("   ") == []


def test_walk_files_filters(tmp_path: Path):
    (tmp_path / "a.md").write_text("hello", encoding="utf-8")
    (tmp_path / "b.py").write_text("print(1)", encoding="utf-8")
    (tmp_path / "c.bin").write_bytes(b"\x00\x01")
    sub = tmp_path / "node_modules"
    sub.mkdir()
    (sub / "skip.md").write_text("no", encoding="utf-8")

    found = {p.name for p in ingest.walk_files(tmp_path)}
    assert found == {"a.md", "b.py"}  # .bin unsupported; node_modules skipped


async def test_ask_streams_cited_answer(monkeypatch):
    async def fake_recall(query, k=6):
        return [
            {
                "id": "c1",
                "origin": "imported",
                "ref_id": "src1",
                "title": "notes.md",
                "path": "/x/notes.md",
                "ordinal": 0,
                "text": "GILD is local-first.",
            }
        ]

    monkeypatch.setattr(service, "recall", fake_recall)

    class Prov:
        id = "ollama"

        async def chat_stream(self, req):
            yield TokenFrame(content="GILD is local-first [1].")

    class Provs:
        def get(self, _):
            return Prov()

        def default(self):
            return Prov()

    app = types.SimpleNamespace(state=types.SimpleNamespace(providers=Provs()))

    frames = [f async for f in service.ask(app, "what is gild?")]
    assert frames[0]["type"] == "sources"
    assert frames[0]["sources"][0]["title"] == "notes.md"
    assert frames[0]["sources"][0]["origin"] == "imported"
    assert any(f["type"] == "token" and "[1]" in f["content"] for f in frames)
    assert frames[-1] == {"type": "done"}


async def test_ask_no_hits(monkeypatch):
    async def empty(query, k=6):
        return []

    monkeypatch.setattr(service, "recall", empty)
    app = types.SimpleNamespace(
        state=types.SimpleNamespace(providers=types.SimpleNamespace(get=lambda _: None, default=lambda: None))
    )
    frames = [f async for f in service.ask(app, "x")]
    assert any(f["type"] == "token" for f in frames)
    assert frames[-1] == {"type": "done"}


async def test_pin_and_reminder_update(monkeypatch):
    monkeypatch.setattr(service, "schedule_index", lambda *_a, **_k: None)
    await init_db()

    d = await service.create_document("Reminder doc", "markdown", "body")
    assert d["pinned"] is False and d["remind_at"] is None

    pinned = await service.update_document(d["id"], pinned=True)
    assert pinned["pinned"] is True

    armed = await service.update_document(
        d["id"], remind_at="2999-01-01T00:00:00+00:00", reset_reminder=True
    )
    assert armed["remind_at"] == "2999-01-01T00:00:00+00:00"
    assert armed["reminded"] is False

    await service.delete_document(d["id"])


async def test_concept_map_creates_map_doc(monkeypatch):
    monkeypatch.setattr(service, "schedule_index", lambda *_a, **_k: None)
    await init_db()

    m = await service.create_concept_map(
        "My Map", ["Alpha", "Beta", "Alpha"], [["Alpha", "Beta"]]
    )
    assert m["kind"] == "map"
    assert "[[Alpha]]" in m["content"] and "[[Beta]]" in m["content"]
    # deduped concepts (Alpha appears once in the Concepts line)
    assert m["content"].count("[[Alpha]] · [[Beta]]") == 1

    await service.delete_document(m["id"])


async def test_graph_data_includes_doc_bodies(monkeypatch):
    monkeypatch.setattr(service, "schedule_index", lambda *_a, **_k: None)
    await init_db()

    d = await service.create_document("Linked", "markdown", "See [[Other]].")
    g = await service.graph_data()
    row = next((x for x in g["docs"] if x["id"] == d["id"]), None)
    assert row and row["body"] == "See [[Other]]." and row["kind"] == "markdown"
    assert "sources" in g

    await service.delete_document(d["id"])


async def test_notes_migration_idempotent(monkeypatch):
    """A legacy `notes` row is folded into documents exactly once, even across repeated runs."""
    from sqlalchemy import text

    from gild.db.engine import engine
    from gild.db.settings import set_setting

    monkeypatch.setattr(service, "schedule_index", lambda *_a, **_k: None)
    await init_db()

    note_id = "01TESTNOTE0000000000000000"
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, title TEXT, body TEXT, "
                "pinned INTEGER, remind_at TEXT, channel TEXT, reminded INTEGER, "
                "created_at TEXT, updated_at TEXT)"
            )
        )
        await conn.execute(text("DELETE FROM notes WHERE id = :i"), {"i": note_id})
        await conn.execute(
            text(
                "INSERT INTO notes (id, title, body, pinned, remind_at, channel, reminded, created_at, updated_at) "
                "VALUES (:i, 'Legacy', 'hi [[x]]', 1, NULL, 'browser', 0, '2020-01-01T00:00:00+00:00', "
                "'2020-01-01T00:00:00+00:00')"
            ),
            {"i": note_id},
        )
    await set_setting("documents.notes_migrated", False)

    n1 = await service.migrate_notes()
    assert n1 == 1
    doc = await service.get_document(note_id)
    assert doc and doc["title"] == "Legacy" and doc["pinned"] is True and doc["content"] == "hi [[x]]"

    # Second run: flag is set → no re-migration (deleted docs must NOT resurrect).
    n2 = await service.migrate_notes()
    assert n2 == 0

    await service.delete_document(note_id)
