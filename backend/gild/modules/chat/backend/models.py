"""Chat persistence: sessions and messages (tables namespaced chat_*)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class ChatSession(IDModel, table=True):
    __tablename__ = "chat_sessions"

    title: str = "New chat"
    model: str | None = None


class ChatMessage(IDModel, table=True):
    __tablename__ = "chat_messages"

    session_id: str = Field(foreign_key="chat_sessions.id", index=True)
    role: str  # "user" | "assistant" | "system"
    content: str
