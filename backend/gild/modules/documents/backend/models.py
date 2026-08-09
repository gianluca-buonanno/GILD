"""Unified Documents workspace persistence.

Two item types share one searchable index:
- ``Document`` (authored)  — editable markdown/text with an append-only ``DocumentVersion`` history.
- ``DocSource`` (imported) — a file/folder/upload that was ingested read-only.

BOTH produce rows in the single ``DocChunk`` table, which is the source of truth for chunk text.
Vectors live in the LanceDB "documents" collection and the keyword half in the ``doc_fts`` FTS5
table — both rebuildable from ``DocChunk``. Hybrid recall + cited answers run over that one index,
so retrieval is a single pass with single-table hydration (no per-result branching).
"""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class Document(IDModel, table=True):
    __tablename__ = "documents"

    title: str = "Untitled"
    kind: str = "markdown"  # markdown | html | csv | text | map  (a "note" is just a markdown doc)
    content: str = ""
    # Note-like properties, universal to every authored doc since Notes was folded in here:
    pinned: bool = False
    remind_at: str | None = Field(default=None, index=True)  # ISO-8601 UTC; fires a notification
    channel: str = "browser"  # browser | browser,ntfy | ...
    reminded: bool = False


class DocumentVersion(IDModel, table=True):
    __tablename__ = "document_versions"

    document_id: str = Field(foreign_key="documents.id", index=True)
    content: str
    note: str = ""


class DocSource(IDModel, table=True):
    """An imported file/folder/upload. Its extracted text lives as DocChunk rows."""

    __tablename__ = "doc_sources"

    name: str = ""             # display name (file/folder name)
    path: str = ""             # original on-disk path (folder/file import) or the blob path (upload)
    kind: str = "file"         # file | folder | upload
    status: str = "indexing"   # indexing | ready | error
    file_count: int = 0
    chunk_count: int = 0
    note: str = ""
    blob_path: str = ""        # copied bytes under BLOBS_DIR (uploads only; kept for faithful export)
    # "" = a Workspace import (listed + globally searchable). "chat" = attached to one chat with
    # "Save to Workspace" off: still indexed, but hidden from the Workspace list and from global
    # recall, and deleted with its chat. Added via the additive auto-migration.
    scope: str = Field(default="", index=True)


class DocChunk(IDModel, table=True):
    """One retrievable text chunk from either an authored Document or an imported DocSource."""

    __tablename__ = "doc_chunks"

    origin: str = "imported"       # authored | imported
    ref_id: str = Field(default="", index=True)  # documents.id (authored) OR doc_sources.id (imported)
    title: str = ""                # display title (doc title / file name)
    path: str = ""                 # source file path for jump-to-source (imported); "" for authored
    ordinal: int = 0               # chunk index within its document
    text: str = ""
