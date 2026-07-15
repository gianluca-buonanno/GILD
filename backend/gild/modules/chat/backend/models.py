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


class Persona(IDModel, table=True):
    """A selectable chat persona = a label + a system prompt. Built-ins are seeded at startup."""

    __tablename__ = "chat_personas"

    label: str
    system_prompt: str = ""
    builtin: bool = False
    emoji: str = ""  # retained (empty) for schema compatibility; personas no longer show emojis
