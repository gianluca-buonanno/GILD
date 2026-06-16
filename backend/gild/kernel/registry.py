"""Shared registries: providers (Phase 1) and tools (Phase 3 stub)."""

from __future__ import annotations

from ..providers.base import ModelProvider


class ProviderRegistry:
    def __init__(self) -> None:
        self._providers: dict[str, ModelProvider] = {}

    def register(self, provider: ModelProvider) -> None:
        self._providers[provider.id] = provider

    def get(self, provider_id: str) -> ModelProvider | None:
        return self._providers.get(provider_id)

    def all(self) -> list[ModelProvider]:
        return list(self._providers.values())

    def default(self) -> ModelProvider | None:
        return next(iter(self._providers.values()), None)


class ToolRegistry:
    """Agent tool registry — populated in Phase 3; defined now so the seam exists."""

    def __init__(self) -> None:
        self._tools: dict[str, object] = {}

    def register(self, name: str, tool: object) -> None:
        self._tools[name] = tool

    def all(self) -> list[object]:
        return list(self._tools.values())
