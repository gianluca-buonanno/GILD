"""Native Ollama provider — talks directly to /api/chat for low latency + rich events.

Always uses 127.0.0.1 (never 'localhost') to avoid the Windows IPv6 resolution stall.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

import httpx
import orjson

from ..db.base import new_ulid
from ..log import get_logger
from ..streaming.schema import ErrorFrame, Frame, TokenFrame, ToolCallFrame, UsageFrame
from .base import ChatRequest, ModelInfo, ProviderCaps

log = get_logger("gild.providers.ollama")

# Ollama messages that mean "this model can't run on this machine/build" (corrupt download,
# unsupported architecture like llama3.2-vision's 'mllama' on some builds, or a crashed runner).
# Shared so any consumer (compare, vision, …) can turn the raw 500 into a human explanation.
_LOAD_ERR = ("loading model", "unknown model architecture", "terminated", "unable to load", "no such model")


def is_load_error(msg: str) -> bool:
    m = (msg or "").lower()
    return any(s in m for s in _LOAD_ERR)


# Families known to support native tool-calling (used by the agent in Phase 3).
_TOOL_FAMILIES = ("llama3.1", "llama3.2", "llama3.3", "qwen2.5", "qwen3", "mistral", "command-r")
_VISION_FAMILIES = (
    "llava",
    "llama3.2-vision",
    "qwen2.5-vl",
    "qwen2.5vl",
    "qwen3-vl",
    "qwen3vl",
    "minicpm-v",
    "moondream",
    "gemma3",
)


class OllamaProvider:
    def __init__(self, client: httpx.AsyncClient, base_url: str = "http://127.0.0.1:11434"):
        self.id = "ollama"
        self.label = "Ollama"
        self.requires_network = False  # loopback
        self._client = client
        self.base_url = base_url.rstrip("/")
        self._tools_cache: dict[str, bool] = {}
        self._vision_cache: dict[str, bool] = {}

    async def list_models(self) -> list[ModelInfo]:
        r = await self._client.get(f"{self.base_url}/api/tags")
        r.raise_for_status()
        out: list[ModelInfo] = []
        for m in r.json().get("models", []):
            details = m.get("details", {}) or {}
            out.append(
                ModelInfo(
                    id=m.get("name") or m.get("model"),
                    name=m.get("name") or m.get("model"),
                    size=m.get("size"),
                    family=details.get("family"),
                    details=details,
                )
            )
        return out

    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        payload = {
            "model": req.model,
            # exclude_none keeps the wire clean (e.g. no `images: null` for text-only turns).
            "messages": [m.model_dump(exclude_none=True) for m in req.messages],
            "stream": True,
            "options": req.options or {},
        }
        try:
            async with self._client.stream(
                "POST", f"{self.base_url}/api/chat", json=payload
            ) as resp:
                if resp.status_code != 200:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    yield ErrorFrame(
                        message=f"Ollama returned {resp.status_code}: {body[:300]}",
                        code="provider_http",
                    )
                    return
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = orjson.loads(line)
                    except orjson.JSONDecodeError:
                        continue
                    if obj.get("error"):
                        yield ErrorFrame(message=str(obj["error"]), code="provider")
                        return
                    content = (obj.get("message") or {}).get("content")
                    if content:
                        yield TokenFrame(content=content)
                    if obj.get("done"):
                        dur = obj.get("total_duration")
                        yield UsageFrame(
                            prompt_tokens=obj.get("prompt_eval_count"),
                            completion_tokens=obj.get("eval_count"),
                            total_duration_ms=(dur / 1e6) if dur else None,
                        )
                        return
        except httpx.ConnectError:
            yield ErrorFrame(
                message="Can't reach Ollama at 127.0.0.1:11434 — is the Ollama service running?",
                code="provider_unreachable",
            )

    async def health(self) -> bool:
        try:
            r = await self._client.get(f"{self.base_url}/api/tags")
            return r.status_code == 200
        except httpx.HTTPError:
            return False

    def capabilities(self, model: str) -> ProviderCaps:
        m = model.lower()
        return ProviderCaps(
            tools=any(f in m for f in _TOOL_FAMILIES),
            vision=any(f in m for f in _VISION_FAMILIES),
            ctx_len=None,
        )

    async def pull(self, ref: str) -> AsyncIterator[dict]:
        """Stream Ollama's /api/pull progress (raw status dicts)."""
        async with self._client.stream(
            "POST", f"{self.base_url}/api/pull", json={"model": ref, "stream": True}
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                line = line.strip()
                if not line:
                    continue
                try:
                    yield orjson.loads(line)
                except orjson.JSONDecodeError:
                    continue

    async def delete_model(self, ref: str) -> bool:
        resp = await self._client.request(
            "DELETE", f"{self.base_url}/api/delete", json={"model": ref}
        )
        return resp.status_code == 200

    async def show(self, ref: str) -> dict:
        resp = await self._client.post(f"{self.base_url}/api/show", json={"model": ref})
        resp.raise_for_status()
        return resp.json()

    async def supports_tools(self, model: str) -> bool:
        """Whether the model can do native tool-calling. Prefers Ollama's reported
        capabilities (/api/show), falls back to a family-name heuristic; result is cached.
        A False here routes the agent to the prompted (Tier B/C) tool-calling path."""
        if model in self._tools_cache:
            return self._tools_cache[model]
        native = any(f in model.lower() for f in _TOOL_FAMILIES)
        try:
            caps = (await self.show(model)).get("capabilities")
            if isinstance(caps, list):
                native = "tools" in caps
        except Exception:  # noqa: BLE001 — detection is best-effort; heuristic is the fallback
            pass
        self._tools_cache[model] = native
        return native

    async def supports_vision(self, model: str) -> bool:
        """Whether the model can accept images. Prefers Ollama's reported capabilities
        (/api/show → "vision"), falls back to a family-name heuristic; result is cached."""
        if model in self._vision_cache:
            return self._vision_cache[model]
        vis = any(f in model.lower() for f in _VISION_FAMILIES)
        try:
            caps = (await self.show(model)).get("capabilities")
            if isinstance(caps, list):
                vis = "vision" in caps
        except Exception:  # noqa: BLE001 — detection is best-effort; heuristic is the fallback
            pass
        self._vision_cache[model] = vis
        return vis

    async def agent_stream(
        self,
        model: str,
        messages: list[dict],
        tools: list[dict] | None = None,
        options: dict | None = None,
    ) -> AsyncIterator[Frame]:
        """Stream a tool-calling turn: yields TokenFrame for content and ToolCallFrame for calls."""
        payload: dict = {"model": model, "messages": messages, "stream": True, "options": options or {}}
        if tools:
            payload["tools"] = tools
        try:
            async with self._client.stream(
                "POST", f"{self.base_url}/api/chat", json=payload
            ) as resp:
                if resp.status_code != 200:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    yield ErrorFrame(message=f"Ollama {resp.status_code}: {body[:300]}")
                    return
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = orjson.loads(line)
                    except orjson.JSONDecodeError:
                        continue
                    if obj.get("error"):
                        yield ErrorFrame(message=str(obj["error"]), code="provider")
                        return
                    msg = obj.get("message") or {}
                    if msg.get("content"):
                        yield TokenFrame(content=msg["content"])
                    for tc in msg.get("tool_calls") or []:
                        fn = tc.get("function") or {}
                        raw_args = fn.get("arguments")
                        if isinstance(raw_args, str):
                            try:
                                raw_args = orjson.loads(raw_args)
                            except orjson.JSONDecodeError:
                                raw_args = {}
                        yield ToolCallFrame(
                            id=tc.get("id") or new_ulid(),
                            name=fn.get("name") or "",
                            args=raw_args or {},
                        )
                    if obj.get("done"):
                        dur = obj.get("total_duration")
                        yield UsageFrame(
                            prompt_tokens=obj.get("prompt_eval_count"),
                            completion_tokens=obj.get("eval_count"),
                            total_duration_ms=(dur / 1e6) if dur else None,
                        )
                        return
        except httpx.ConnectError:
            yield ErrorFrame(
                message="Can't reach Ollama at 127.0.0.1:11434 — is the service running?",
                code="provider_unreachable",
            )
