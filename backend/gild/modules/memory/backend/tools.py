"""Memory tools contributed to the agent's tool registry (via the module manifest)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from gild.tools.base import Tool, ToolContext, ToolResult

from . import service


class RecallArgs(BaseModel):
    query: str
    k: int = Field(default=5, ge=1, le=20)


class WriteArgs(BaseModel):
    text: str
    kind: str = "fact"


async def _recall(args: RecallArgs, ctx: ToolContext) -> ToolResult:
    hits = await service.recall(args.query, args.k)
    return ToolResult(output=[{"kind": h["kind"], "text": h["text"]} for h in hits])


async def _write(args: WriteArgs, ctx: ToolContext) -> ToolResult:
    m = await service.write_memory(args.text, kind=args.kind, source="agent")
    return ToolResult(output={"id": m["id"], "saved": True})


def memory_tools() -> list[Tool]:
    return [
        Tool(
            "memory.recall",
            "Recall relevant long-term memories (hybrid vector + keyword search).",
            RecallArgs, _recall, reads_only=True,
        ),
        Tool(
            "memory.write",
            "Save a durable memory about the user or task for future sessions.",
            WriteArgs, _write, reads_only=False,
        ),
    ]
