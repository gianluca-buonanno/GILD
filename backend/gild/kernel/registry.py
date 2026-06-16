"""Provider registry (id -> ModelProvider). The tool registry lives in gild/tools/base.py."""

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
