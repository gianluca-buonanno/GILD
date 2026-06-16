"""MCP client adapter.

GILD is an MCP *client*: each configured server's tools are registered into the shared tool
registry as ``mcp.<server>.<tool>``. They are treated as untrusted/external, so every MCP tool
defaults to dangerous + requires_approval (the agent surfaces each call for the user's OK).

Config: config/mcp.json -> {"servers": {"<name>": {"command": "...", "args": [...], "env": {...}}}}.
Stdio transport in v1. Everything is best-effort: a missing package, missing config, or a server
that fails to start is logged and skipped — it never takes down the app.
"""

from __future__ import annotations

import json
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict

from ..log import get_logger
from ..tools.base import Tool, ToolContext, ToolResult

log = get_logger("gild.mcp")

_REPO_ROOT = Path(__file__).resolve().parents[3]


def load_config() -> dict:
    cfg = _REPO_ROOT / "config" / "mcp.json"
    if not cfg.exists():
        return {}
    try:
        return json.loads(cfg.read_text("utf-8")).get("servers", {}) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("mcp.json parse error: %s", exc)
        return {}


class _MCPArgs(BaseModel):
    # Permissive: the real schema is advertised via parameters_schema; we pass args through.
    model_config = ConfigDict(extra="allow")


def _make_tool(server: str, mtool: Any, session: Any) -> Tool:
    schema = getattr(mtool, "inputSchema", None) or {"type": "object", "properties": {}}
    desc = (getattr(mtool, "description", None) or f"MCP tool '{mtool.name}' from '{server}'")[:300]

    async def handler(args: BaseModel, ctx: ToolContext) -> ToolResult:
        try:
            res = await session.call_tool(mtool.name, arguments=args.model_dump())
        except Exception as exc:  # noqa: BLE001
            return ToolResult(ok=False, error=f"MCP call failed: {exc}")
        parts = [getattr(c, "text", "") for c in (getattr(res, "content", None) or [])]
        text = "\n".join(p for p in parts if p)
        if getattr(res, "isError", False):
            return ToolResult(ok=False, error=text or "tool error")
        return ToolResult(ok=True, output=text)

    return Tool(
        name=f"mcp.{server}.{mtool.name}",
        description=desc,
        args_model=_MCPArgs,
        handler=handler,
        dangerous=True,
        reads_only=False,
        requires_approval=True,
        parameters_schema=schema,
    )


async def connect_servers(servers: dict, registry: Any, stack: AsyncExitStack) -> int:
    if not servers:
        return 0
    try:
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
    except ImportError:
        log.warning("mcp package not installed; skipping MCP servers")
        return 0

    total = 0
    for server, conf in servers.items():
        command = conf.get("command")
        if not command:
            log.warning("MCP server '%s' has no 'command' (only stdio is supported in v1)", server)
            continue
        try:
            params = StdioServerParameters(
                command=command, args=conf.get("args", []), env=conf.get("env")
            )
            read, write = await stack.enter_async_context(stdio_client(params))
            session = await stack.enter_async_context(ClientSession(read, write))
            await session.initialize()
            tools = (await session.list_tools()).tools
            for mtool in tools:
                registry.register(_make_tool(server, mtool, session))
            total += len(tools)
            log.info("MCP '%s': registered %d tool(s)", server, len(tools))
        except Exception as exc:  # noqa: BLE001
            log.warning("MCP server '%s' failed to connect: %s", server, exc)
    return total
