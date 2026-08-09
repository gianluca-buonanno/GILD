"""Chat persistence: sessions, messages, and personas (tables namespaced chat_*)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class ChatSession(IDModel, table=True):
    __tablename__ = "chat_sessions"

    title: str = "New chat"
    model: str | None = None
    # Persona snapshot: the resolved system prompt is FROZEN onto the session (so regenerate +
    # distill work with no lookup, and it survives the persona being edited/deleted). persona_id
    # is kept only so the picker can reflect the session's choice. Both added via additive migration.
    persona_id: str | None = None
    system_prompt: str = ""


class ChatMessage(IDModel, table=True):
    __tablename__ = "chat_messages"

    session_id: str = Field(foreign_key="chat_sessions.id", index=True)
    role: str  # "user" | "assistant" | "system"
    content: str


class ChatAttachment(IDModel, table=True):
    """A file attached to a chat. The bytes, extracted text and index live in the Documents
    module as a ``DocSource``; this row is only the chat↔source link plus the user's
    "Save to Workspace" choice (``saved=False`` ⇒ the source dies with the chat)."""

    __tablename__ = "chat_attachments"

    session_id: str = Field(foreign_key="chat_sessions.id", index=True)
    source_id: str = Field(index=True)  # doc_sources.id — deliberately not an FK across modules
    name: str = ""
    size: int = 0
    saved: bool = True


class Persona(IDModel, table=True):
    """A selectable chat persona = a label + a system prompt. Built-ins are seeded at startup."""

    __tablename__ = "chat_personas"

    label: str
    system_prompt: str = ""
    builtin: bool = False
    emoji: str = ""  # retained (empty) for schema compatibility; personas no longer show emojis
