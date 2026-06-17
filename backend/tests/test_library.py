"""Library: chunking, file discovery, and the cited-ask flow (no fastembed/LanceDB needed)."""

from __future__ import annotations

import types
from pathlib import Path

from gild.modules.library.backend import ingest, service
from gild.streaming.schema import TokenFrame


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
        return [{"title": "notes.md", "doc_path": "/x/notes.md", "text": "GILD is local-first."}]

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
