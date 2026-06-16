"""Skills exposed to the agent as tools (so the module stays decoupled from the agent)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from gild.tools.base import Tool, ToolContext, ToolResult

from . import service


class ListArgs(BaseModel):
    query: str = Field(default="", description="Optional task description to find relevant skills")


class GetArgs(BaseModel):
    slug: str


async def _list(args: ListArgs, ctx: ToolContext) -> ToolResult:
    skills = service.find_relevant(args.query) if args.query.strip() else service.list_skills()
    return ToolResult(
        output=[{"slug": s["slug"], "name": s["name"], "description": s["description"]} for s in skills]
    )


async def _get(args: GetArgs, ctx: ToolContext) -> ToolResult:
    s = service.get_skill(args.slug)
    if not s:
        return ToolResult(ok=False, error="skill not found")
    return ToolResult(output={"name": s["name"], "body": s["body"]})


def skills_tools() -> list[Tool]:
    return [
        Tool(
            "skills.list",
            "List saved skills/procedures (pass a task query to get the most relevant ones).",
            ListArgs, _list, reads_only=True,
        ),
        Tool(
            "skills.get",
            "Read a saved skill's full step-by-step instructions by slug.",
            GetArgs, _get, reads_only=True,
        ),
    ]
