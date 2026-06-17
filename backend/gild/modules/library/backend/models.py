"""Library persistence: indexed local sources (folders/files) and their text chunks.

SQLite is the source of truth for chunk text + metadata; vectors live in the LanceDB "library"
collection (rebuildable from these rows) and the keyword half in the `library_fts` FTS5 table.
"""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class LibrarySource(IDModel, table=True):
    __tablename__ = "library_sources"

    path: str
    kind: str = "folder"  # folder | file
    status: str = "ready"  # indexing | ready | error
    file_count: int = 0
    chunk_count: int = 0
    note: str = ""


class LibraryChunk(IDModel, table=True):
    __tablename__ = "library_chunks"

    source_id: str = Field(foreign_key="library_sources.id", index=True)
    doc_path: str = Field(index=True)  # absolute path of the file this chunk came from
    title: str = ""  # display name (file name)
    ordinal: int = 0  # chunk index within the document
    text: str
