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


class RecordingProvider(FakeProvider):
    """Captures every ChatRequest so tests can assert on what the model was actually asked."""

    def __init__(self) -> None:
        self.requests: list[ChatRequest] = []

    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        self.requests.append(req)
        yield TokenFrame(content="ok")
        yield UsageFrame(completion_tokens=1)


def test_regenerate_modifiers_materially_change_the_request():
    """Shorter vs Longer must reach the provider as genuinely different asks.

    Output *length* can only be asserted against a real model, so this pins the two levers that
    produce it: a quantified directive delivered as the LAST message, and a per-modifier
    num_predict cap. It also pins that the reference draft never leaks into stored history.
    """
    from gild.main import app

    with TestClient(app) as client:
        prov = RecordingProvider()
        client.app.state.providers._providers["ollama"] = prov

        r1 = client.post("/api/m/chat/stream", json={"content": "explain tcp", "model": "fake"})
        sid = _session_id(r1.text)
        assert sid

        def regen(mod: str | None) -> ChatRequest:
            body = {"session_id": sid, "regenerate": True, "model": "fake"}
            if mod:
                body["regenerate_modifier"] = mod
            client.post("/api/m/chat/stream", json=body)
            return prov.requests[-1]

        short, long = regen("shorter"), regen("longer")

        # The directive is the final message, not buried in the leading persona block.
        assert short.messages[-1].role == "system" and long.messages[-1].role == "system"
        assert "at most 120 words" in short.messages[-1].content
        assert "three times as long" in long.messages[-1].content
        assert short.messages[-1].content != long.messages[-1].content

        # Sampling actually differs — this is what moves length in practice.
        assert short.options["num_predict"] < long.options["num_predict"]

        # The draft being replaced is passed as reference…
        assert "<previous_answer>" in short.messages[-1].content
        # …but is never persisted, and regenerate still leaves exactly one answer behind.
        stored = client.get(f"/api/m/chat/sessions/{sid}/messages").json()
        assert [m["role"] for m in stored] == ["user", "assistant"]
        assert "<previous_answer>" not in stored[-1]["content"]

        # A plain re-roll gets no modifier text but is still told to differ, with a hotter sample.
        plain = regen(None)
        assert "genuinely differently" in plain.messages[-1].content
        assert plain.options["temperature"] == 1.0

        client.delete(f"/api/m/chat/sessions/{sid}")
