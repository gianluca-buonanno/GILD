"""Phase 1 acceptance: the chat endpoint emits well-formed SSE token + done frames."""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi.testclient import TestClient

from gild.providers.base import ChatRequest, ModelInfo, ProviderCaps
from gild.streaming.schema import Frame, TokenFrame, UsageFrame


class FakeProvider:
    id = "ollama"
    label = "Fake"
    requires_network = False

    async def list_models(self) -> list[ModelInfo]:
        return [ModelInfo(id="fake", name="fake")]

    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        for tok in ["Hello", ", ", "world", "!"]:
            yield TokenFrame(content=tok)
        yield UsageFrame(completion_tokens=4)

    async def health(self) -> bool:
        return True

    def capabilities(self, model: str) -> ProviderCaps:
        return ProviderCaps(tools=False)


def test_chat_stream_emits_tokens_and_done():
    from gild.main import app

    with TestClient(app) as client:
        # Swap the real Ollama provider for a deterministic fake (post-startup).
        client.app.state.providers._providers["ollama"] = FakeProvider()
        resp = client.post("/api/m/chat/stream", json={"content": "hi", "model": "fake"})
        assert resp.status_code == 200
        body = resp.text
        assert '"type":"token"' in body
        assert "Hello" in body and "world" in body
        assert '"type":"done"' in body


def test_capabilities_shape():
    from gild.main import app

    with TestClient(app) as client:
        client.app.state.providers._providers["ollama"] = FakeProvider()
        data = client.get("/api/kernel/capabilities").json()
        assert "offline" in data and "providers" in data
        assert any(p["id"] == "ollama" for p in data["providers"])
