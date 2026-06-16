"""Compare: one stateless single-model stream. The frontend fans out N of these (one per
model) into N columns — backend stays stateless and each stream is independent.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from gild.config import get_settings
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import DoneFrame, ErrorFrame, Frame

settings = get_settings()


async def run_compare_stream(
    app: Any, model: str, prompt: str, system: str | None = None
) -> AsyncIterator[Frame]:
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider available.")
        return
    model = model or settings.default_model
    messages = []
    if system:
        messages.append(ChatMessage(role="system", content=system))
    messages.append(ChatMessage(role="user", content=prompt))
    try:
        async for frame in provider.chat_stream(ChatRequest(model=model, messages=messages)):
            if frame.type in ("token", "error"):
                yield frame
    except Exception as exc:  # noqa: BLE001
        yield ErrorFrame(message=f"compare failed: {exc}")
        return
    yield DoneFrame(model=model)
