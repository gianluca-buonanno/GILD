"""Document persistence: a document + an append-only version history (for undo/diff)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class Document(IDModel, table=True):
    __tablename__ = "documents"

    title: str = "Untitled"
    kind: str = "markdown"  # markdown | html | csv | text
    content: str = ""


class DocumentVersion(IDModel, table=True):
    __tablename__ = "document_versions"

    document_id: str = Field(foreign_key="documents.id", index=True)
    content: str
    note: str = ""
