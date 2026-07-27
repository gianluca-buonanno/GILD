"""Phase 1 acceptance: the chat endpoint emits well-formed SSE token + done frames."""

from __future__ import annotations

from collections.abc import AsyncIterator

from fastapi.testclient import TestClient

from gild.providers.base import ChatRequest, ModelInfo, ProviderCaps
from gild.streaming.schema import ErrorFrame, Frame, TokenFrame, UsageFrame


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


class FlakyProvider(FakeProvider):
    """Streams a full answer first, then (on the regenerate) emits a partial token and errors."""

    def __init__(self) -> None:
        self.calls = 0

    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        self.calls += 1
        if self.calls == 1:
            for tok in ["Complete", " answer"]:
                yield TokenFrame(content=tok)
            yield UsageFrame(completion_tokens=2)
        else:
            yield TokenFrame(content="Partial")  # a partial slips through before the drop
            yield ErrorFrame(message="provider dropped mid-stream", code="provider")


def _session_id(sse_text: str) -> str | None:
    import json

    for line in sse_text.splitlines():
        if line.startswith("data:"):
            ev = json.loads(line[5:].strip())
            if ev.get("type") == "done":
                return ev.get("session_id")
    return None


def test_regenerate_error_preserves_old_answer():
    """A regenerate that errors mid-stream must NOT replace the original answer with a partial."""
    from gild.main import app

    with TestClient(app) as client:
        client.app.state.providers._providers["ollama"] = FlakyProvider()

        r1 = client.post("/api/m/chat/stream", json={"content": "hi", "model": "fake"})
        assert r1.status_code == 200
        sid = _session_id(r1.text)
        assert sid
        before = [m for m in client.get(f"/api/m/chat/sessions/{sid}/messages").json() if m["role"] == "assistant"]
        assert len(before) == 1 and before[0]["content"] == "Complete answer"

        r2 = client.post("/api/m/chat/stream", json={"session_id": sid, "regenerate": True, "model": "fake"})
        assert r2.status_code == 200
        assert '"type":"error"' in r2.text  # the regenerate failed

        after = [m for m in client.get(f"/api/m/chat/sessions/{sid}/messages").json() if m["role"] == "assistant"]
        assert len(after) == 1, f"expected the original answer to survive, got {len(after)} assistant messages"
        assert after[0]["content"] == "Complete answer", f"original answer was lost, got {after[0]['content']!r}"

        client.delete(f"/api/m/chat/sessions/{sid}")
