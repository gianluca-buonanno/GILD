"""Agent tools from the documents module: unified knowledge recall over memory + documents.

The two stores stay separate (a memory is a curated fact about the user; a doc chunk is arbitrary
file content), but the agent gets ONE tool to search across both — results are labeled by source so
the model knows what it's looking at. This is the correct "unified recall": deliberate + labeled,
without polluting the memory-only consumers (chat's system-prompt injection, the Memory page).
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from gild.tools.base import Tool, ToolContext, ToolResult

from . import service


class KnowledgeArgs(BaseModel):
    query: str
    k: int = Field(default=6, ge=1, le=20)


async def _recall_knowledge(args: KnowledgeArgs, ctx: ToolContext) -> ToolResult:
    from gild.modules.memory.backend import service as memory_service

    # Search each store independently so one failing arm still returns the other's results.
    out: list[dict] = []
    try:
        for m in await memory_service.recall(args.query, args.k):
            out.append({"source": "memory", "text": m["text"]})
    except Exception:  # noqa: BLE001 — degrade gracefully; the other arm may still have hits
        pass
    try:
        for c in await service.recall(args.query, args.k):
            out.append({"source": f"document:{c.get('title') or 'untitled'}", "text": (c.get("text") or "")[:600]})
    except Exception:  # noqa: BLE001
        pass
    return ToolResult(output=out)


def knowledge_tools() -> list[Tool]:
    return [
        Tool(
            "knowledge.recall",
            "Search EVERYTHING the user has stored in one query — their long-term memories "
            "(facts/preferences/goals) AND their documents & imported files. Results are labeled by "
            "source ('memory' or 'document:<title>'). Use it to ground answers in the user's own knowledge.",
            KnowledgeArgs, _recall_knowledge, reads_only=True,
        ),
    ]
