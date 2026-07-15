"""One provider that speaks the OpenAI /v1/chat/completions SSE dialect.

Covers llama.cpp llama-server, vLLM, LM Studio, OpenRouter, OpenAI, and GitHub Copilot —
"support every backend" mostly collapses to TOML config, not code. Remote (non-loopback)
instances are network-flagged and go dark when the offline kill-switch is on.
"""

from __future__ import annotations

import os
from collections.abc import AsyncIterator

import httpx
import orjson

from ..net import is_loopback
from ..streaming.schema import ErrorFrame, Frame, TokenFrame, UsageFrame
from .base import ChatRequest, ModelInfo, ProviderCaps


class OpenAICompatProvider:
    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        id: str,
        base_url: str,
        label: str | None = None,
        api_key_env: str | None = None,
    ):
        self.id = id
        self.label = label or id
        self._client = client
        self.base_url = base_url.rstrip("/")
        self._api_key_env = api_key_env
        self.requires_network = not is_loopback(httpx.URL(self.base_url).host)

    def _headers(self) -> dict[str, str]:
        key = os.environ.get(self._api_key_env) if self._api_key_env else None
        return {"Authorization": f"Bearer {key}"} if key else {}

    async def list_models(self) -> list[ModelInfo]:
        r = await self._client.get(f"{self.base_url}/models", headers=self._headers())
        r.raise_for_status()
        return [ModelInfo(id=m["id"], name=m["id"]) for m in r.json().get("data", [])]

    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[Frame]:
        payload = {
            "model": req.model,
            # exclude_none keeps the wire clean (no `images: null` on text-only turns), matching ollama.py.
            "messages": [m.model_dump(exclude_none=True) for m in req.messages],
            "stream": True,
            **(req.options or {}),
        }
        async with self._client.stream(
            "POST", f"{self.base_url}/chat/completions", json=payload, headers=self._headers()
        ) as resp:
            if resp.status_code != 200:
                body = (await resp.aread()).decode("utf-8", "replace")
                yield ErrorFrame(message=f"{self.label} {resp.status_code}: {body[:300]}")
                return
            async for line in resp.aiter_lines():
                line = line.strip()
                if not line or not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    yield UsageFrame()
                    return
                try:
                    obj = orjson.loads(data)
                except orjson.JSONDecodeError:
                    continue
                delta = (obj.get("choices") or [{}])[0].get("delta", {})
                if delta.get("content"):
                    yield TokenFrame(content=delta["content"])

    async def health(self) -> bool:
        try:
            r = await self._client.get(f"{self.base_url}/models", headers=self._headers())
            return r.status_code < 500
        except httpx.HTTPError:
            return False

    def capabilities(self, model: str) -> ProviderCaps:
        return ProviderCaps(tools=True, vision=False, ctx_len=None)
