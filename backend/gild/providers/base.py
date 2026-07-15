"""The ModelProvider protocol — the keystone of GILD's model layer.

Chat, Agent, Compare, and Research only ever talk to this interface; swapping or adding a
backend (Ollama, llama.cpp, vLLM, OpenRouter, OpenAI, Copilot) never touches feature code.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Protocol, runtime_checkable

from pydantic import BaseModel

from ..streaming.schema import Frame


class ChatMessage(BaseModel):
    role: str  # "system" | "user" | "assistant" | "tool"
    content: str
    # Base64-encoded images (no data-URL prefix) for vision models; omitted from the wire when None.
    images: list[str] | None = None


class ChatRequest(BaseModel):
    model: str
    messages: list[ChatMessage]
    options: dict = {}  # provider-passthrough (temperature, num_ctx, ...)


class ModelInfo(BaseModel):
    id: str
    name: str
    size: int | None = None
    family: str | None = None
    details: dict = {}


class ProviderCaps(BaseModel):
    tools: bool = False
    vision: bool = False
    ctx_len: int | None = None


@runtime_checkable
class ModelProvider(Protocol):
    id: str
    label: str
    requires_network: bool

    async def list_models(self) -> list[ModelInfo]: ...

    def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        """Async generator yielding the typed streaming frames."""
        ...

    async def health(self) -> bool: ...

    def capabilities(self, model: str) -> ProviderCaps: ...
