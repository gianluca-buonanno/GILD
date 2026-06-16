"""Bounded ReAct agent loop.

Each step streams a tool-calling model turn; if the model calls tools, we dispatch them
(pausing for approval on dangerous ones), feed the results back, and loop — up to MAX_STEPS.
All steps stream over the shared SSE taxonomy (token / tool_call / tool_result / approval_request / done).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

import orjson

from gild.config import get_settings
from gild.streaming.schema import ApprovalRequestFrame, DoneFrame, ErrorFrame, Frame, ToolResultFrame
from gild.tools.base import ToolContext, ToolResult

settings = get_settings()
MAX_STEPS = 6
_APPROVAL_TIMEOUT = 120
_pending: dict[str, asyncio.Future] = {}

SYSTEM = (
    "You are GILD — a local AI agent running entirely on the user's own machine. You can call tools "
    "to get real information and take actions; tool results are returned to you. Rules: plan briefly, "
    "then call the most useful tool(s); NEVER fabricate tool output or file contents. Prefer "
    "memory.recall to load relevant context about the user before answering, and memory.write to save "
    "durable facts or preferences you learn. Some tools (file writes, shell) require the user's "
    "approval — call them normally and the user will approve or deny. If the task might match a saved "
    "procedure, call skills.list (with a short query) and skills.get to follow its steps. When you have "
    "enough information, stop calling tools and give a clear, concise final answer."
)


def _ollama_tools(registry: Any) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": t.name,
                "description": t.description,
                "parameters": t.args_model.model_json_schema(),
            },
        }
        for t in registry.all()
    ]


def resolve_approval(call_id: str, approved: bool) -> bool:
    fut = _pending.get(call_id)
    if fut and not fut.done():
        fut.set_result(bool(approved))
        return True
    return False


async def _wait_approval(call_id: str) -> bool:
    loop = asyncio.get_event_loop()
    fut: asyncio.Future = loop.create_future()
    _pending[call_id] = fut
    try:
        return await asyncio.wait_for(fut, _APPROVAL_TIMEOUT)
    except asyncio.TimeoutError:
        return False
    finally:
        _pending.pop(call_id, None)


async def _dispatch(app: Any, tool: Any, args: dict) -> ToolResult:
    try:
        parsed = tool.args_model(**(args or {}))
    except Exception as e:  # noqa: BLE001
        # Enrich so a small model can self-correct on the next turn.
        schema = tool.parameters_schema or tool.args_model.model_json_schema()
        props = schema.get("properties", schema) if isinstance(schema, dict) else schema
        return ToolResult(
            ok=False,
            error=(
                f"invalid arguments for {tool.name}: {e}. "
                f"Expected parameters: {orjson.dumps(props).decode()[:400]}. "
                f"You sent: {orjson.dumps(args or {}).decode()[:200]}. Fix the arguments and call again."
            ),
        )
    try:
        return await tool.handler(parsed, ToolContext(app=app))
    except Exception as e:  # noqa: BLE001
        return ToolResult(ok=False, error=f"tool error: {e}")


async def run_agent(app: Any, model: str | None, content: str) -> AsyncIterator[Frame]:
    registry = app.state.tools
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None or not hasattr(provider, "agent_stream"):
        yield ErrorFrame(message="The selected provider doesn't support tool-calling.", code="no_agent_provider")
        return

    model = model or settings.default_model
    tools = _ollama_tools(registry)
    messages: list[dict] = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": content}]

    for _step in range(MAX_STEPS):
        calls = []
        content_acc: list[str] = []
        async for frame in provider.agent_stream(model, messages, tools, {"temperature": 0.2}):
            if frame.type == "token":
                content_acc.append(frame.content)
                yield frame
            elif frame.type == "tool_call":
                calls.append(frame)
                yield frame
            elif frame.type == "error":
                yield frame
                return
            # usage frames ignored

        if not calls:
            yield DoneFrame(model=model)
            return

        messages.append(
            {
                "role": "assistant",
                "content": "".join(content_acc),
                "tool_calls": [{"function": {"name": c.name, "arguments": c.args}} for c in calls],
            }
        )

        for c in calls:
            tool = registry.get(c.name)
            if tool is None:
                yield ToolResultFrame(id=c.id, error=f"unknown tool '{c.name}'")
                messages.append({"role": "tool", "name": c.name, "content": f"error: unknown tool '{c.name}'"})
                continue

            if tool.requires_approval:
                yield ApprovalRequestFrame(call_id=c.id, name=c.name, args=c.args)
                approved = await _wait_approval(c.id)
                result = (
                    await _dispatch(app, tool, c.args)
                    if approved
                    else ToolResult(ok=False, error="denied by user")
                )
            else:
                result = await _dispatch(app, tool, c.args)

            out = result.output if result.ok else {"error": result.error}
            yield ToolResultFrame(id=c.id, result=out, error=None if result.ok else result.error)
            messages.append({"role": "tool", "name": c.name, "content": orjson.dumps(out).decode()})

    yield DoneFrame(model=model)
