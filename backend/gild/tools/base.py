"""Tool framework: typed args (Pydantic), async handler, safety flags, registry."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel


class ToolResult(BaseModel):
    ok: bool = True
    output: Any = None
    error: str | None = None


@dataclass
class ToolContext:
    app: Any = None  # FastAPI app — for shared registries / http client


Handler = Callable[[BaseModel, "ToolContext"], "Awaitable[ToolResult]"]


@dataclass
class Tool:
    name: str
    description: str
    args_model: type[BaseModel]
    handler: Handler
    dangerous: bool = False
    reads_only: bool = True
    requires_network: bool = False
    requires_approval: bool = False
    parameters_schema: dict | None = None  # explicit JSON schema (e.g. from an MCP tool)

    def spec(self) -> dict:
        return {
            "name": self.name,
            "description": self.description,
            "parameters": self.parameters_schema or self.args_model.model_json_schema(),
            "dangerous": self.dangerous,
            "requires_network": self.requires_network,
            "requires_approval": self.requires_approval,
        }


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        self._tools[tool.name] = tool

    def register_all(self, tools: list[Tool]) -> None:
        for t in tools:
            self.register(t)

    def get(self, name: str) -> Tool | None:
        return self._tools.get(name)

    def all(self) -> list[Tool]:
        return list(self._tools.values())

    def specs(self) -> list[dict]:
        return [t.spec() for t in self._tools.values()]
