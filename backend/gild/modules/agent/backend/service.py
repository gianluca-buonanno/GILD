"""Bounded ReAct agent loop with three tool-calling tiers.

Tier A (native): models that support Ollama's `tools` API return structured tool_calls.
Tier B/C (prompted): models WITHOUT native tool support — we inject a tool manual + a
JSON-first protocol and parse the reply with a tolerant parser (fenced JSON / bare JSON /
ReAct `Action:`), so smaller models can still drive tools. Both tiers stream over the SAME
SSE taxonomy (token / tool_call / tool_result / approval_request / done), so the UI is
identical, and dangerous tools pause for approval in either tier.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any

import orjson

from gild.config import get_settings
from gild.db.base import new_ulid
from gild.kernel.activity import activity
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import (
    ApprovalRequestFrame,
    DoneFrame,
    ErrorFrame,
    Frame,
    ProgressFrame,
    ToolCallFrame,
    ToolResultFrame,
)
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

# Tier B/C: the same intent as SYSTEM, but spelled out as a text protocol the model emits and
# we parse (no native tool API). The available-tools manual is appended at call time.
PROMPTED_SYSTEM = (
    "You are GILD — a local AI agent on the user's own machine. You can use tools to get real "
    "information and take actions. To call a tool, reply with ONLY a single fenced code block and "
    "nothing else:\n"
    '```json\n{"tool": "<tool_name>", "args": {"<arg>": "<value>"}}\n```\n'
    "You then receive the tool's result and may call another tool or answer. When you have enough "
    "information, reply normally with your final answer and NO code block. NEVER fabricate tool "
    "results or file contents. Prefer memory.recall to load context about the user first, and "
    "memory.write to save durable facts. Some tools (file writes, shell) require the user's approval "
    "— call them normally and the user will approve or deny."
)


def _ollama_tools(registry: Any) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters_schema or t.args_model.model_json_schema(),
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


# ── Tier B/C: prompted tool-call parsing ──────────────────────────────────────
def _tool_manual(registry: Any) -> str:
    lines = []
    for t in registry.all():
        schema = t.parameters_schema or t.args_model.model_json_schema()
        props = schema.get("properties", {}) if isinstance(schema, dict) else {}
        args = ", ".join(props.keys()) or "no args"
        lines.append(f"- {t.name}({args}): {t.description}")
    return "\n".join(lines)


def _json_objects(text: str) -> list[str]:
    """Return top-level ``{...}`` substrings by brace matching (string- and nesting-aware)."""
    out: list[str] = []
    depth, start = 0, -1
    in_str, esc = False, False
    for i, ch in enumerate(text):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            if depth == 0:
                start = i
            depth += 1
        elif ch == "}" and depth > 0:
            depth -= 1
            if depth == 0 and start >= 0:
                out.append(text[start : i + 1])
    return out


def _parse_tool_call(text: str, valid: set[str]) -> tuple[str, dict] | None:
    """Find a tool call in free model text. Accepts a JSON object with a tool/name/action key
    (covers fenced ```json blocks and bare objects) or a ReAct 'Action:/Action Input:' pair.
    Only returns calls that name a KNOWN tool, so incidental JSON in an answer isn't mistaken
    for a call."""
    for cand in _json_objects(text):
        try:
            obj = orjson.loads(cand)
        except orjson.JSONDecodeError:
            continue
        if not isinstance(obj, dict):
            continue
        name = obj.get("tool") or obj.get("name") or obj.get("action")
        if not isinstance(name, str) or name not in valid:
            continue
        args = obj.get("args")
        if args is None:
            args = obj.get("arguments")
        if args is None:
            args = obj.get("input")
        if isinstance(args, str):
            try:
                args = orjson.loads(args)
            except orjson.JSONDecodeError:
                args = {}
        return name, (args if isinstance(args, dict) else {})

    m = re.search(r"Action\s*:\s*([\w.\-]+)\s*[\r\n]+\s*Action Input\s*:\s*(.+)", text, re.S | re.I)
    if m and m.group(1) in valid:
        raw = m.group(2).strip()
        args: dict = {}
        for cand in _json_objects(raw):
            try:
                parsed = orjson.loads(cand)
            except orjson.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                args = parsed
                break
        return m.group(1), args
    return None


def _append_result(messages: list[dict], name: str, out: Any, native: bool) -> None:
    payload = out if isinstance(out, str) else orjson.dumps(out).decode()
    if native:
        messages.append({"role": "tool", "name": name, "content": payload})
    else:
        # Non-native models don't understand a 'tool' role — feed the result back as user text.
        messages.append({"role": "user", "content": f"Tool result for {name}:\n{payload}"})


async def _do_call(
    app: Any, registry: Any, name: str, args: dict, call_id: str, messages: list[dict], native: bool,
    approval: str,
) -> AsyncIterator[Frame]:
    """Run one tool call (honoring the approval policy), emit its result frame, and append the
    result to `messages` in the format the active tier understands."""
    tool = registry.get(name)
    if tool is None:
        yield ToolResultFrame(id=call_id, error=f"unknown tool '{name}'")
        _append_result(messages, name, {"error": f"unknown tool '{name}'"}, native)
        return

    if tool.requires_approval:
        if approval == "auto_approve":
            approved = True
        elif approval == "auto_deny":
            approved = False
        else:  # interactive — pause for the user (approve-each gate)
            yield ApprovalRequestFrame(call_id=call_id, name=name, args=args)
            approved = await _wait_approval(call_id)
        if approved:
            result = await _dispatch(app, tool, args)
        else:
            denied = "denied by user" if approval == "interactive" else "denied (unattended scheduled run)"
            result = ToolResult(ok=False, error=denied)
    else:
        result = await _dispatch(app, tool, args)

    out = result.output if result.ok else {"error": result.error}
    yield ToolResultFrame(id=call_id, result=out, error=None if result.ok else result.error)
    _append_result(messages, name, out, native)


async def _run_native(
    app: Any, provider: Any, registry: Any, model: str, content: str, approval: str
) -> AsyncIterator[Frame]:
    """Tier A: native Ollama tool-calling."""
    tools = _ollama_tools(registry)
    messages: list[dict] = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": content}]

    for _step in range(MAX_STEPS):
        calls: list[ToolCallFrame] = []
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
            async for f in _do_call(app, registry, c.name, c.args, c.id, messages, native=True, approval=approval):
                yield f

    yield DoneFrame(model=model)


async def _run_prompted(
    app: Any, provider: Any, registry: Any, model: str, content: str, approval: str
) -> AsyncIterator[Frame]:
    """Tier B/C: prompted tool-calling for models without native tool support."""
    valid = {t.name for t in registry.all()}
    system = PROMPTED_SYSTEM + "\n\nAvailable tools:\n" + _tool_manual(registry)
    messages: list[dict] = [{"role": "system", "content": system}, {"role": "user", "content": content}]

    yield ProgressFrame(status="Compatibility mode — this model has no native tool-calling.")

    for _step in range(MAX_STEPS):
        acc: list[str] = []
        req = ChatRequest(
            model=model,
            messages=[ChatMessage(role=m["role"], content=m["content"]) for m in messages],
            options={"temperature": 0.2},
        )
        async for frame in provider.chat_stream(req):
            if frame.type == "token":
                acc.append(frame.content)
                yield frame
            elif frame.type == "error":
                yield frame
                return

        text = "".join(acc)
        call = _parse_tool_call(text, valid)
        if call is None:
            yield DoneFrame(model=model)
            return

        name, args = call
        messages.append({"role": "assistant", "content": text})
        call_id = new_ulid()
        yield ToolCallFrame(id=call_id, name=name, args=args)
        async for f in _do_call(app, registry, name, args, call_id, messages, native=False, approval=approval):
            yield f

    yield DoneFrame(model=model)


async def run_agent(
    app: Any, model: str | None, content: str, approval: str = "interactive"
) -> AsyncIterator[Frame]:
    """approval: 'interactive' (UI approve-each) | 'auto_deny' | 'auto_approve' (for unattended runs)."""
    registry = app.state.tools
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider available.", code="no_provider")
        return
    model = model or settings.default_model

    # Pick the tool-calling tier: native if the model reports tool support, else prompted.
    native = False
    if hasattr(provider, "supports_tools"):
        try:
            native = await provider.supports_tools(model)
        except Exception:  # noqa: BLE001
            native = hasattr(provider, "agent_stream")
    elif hasattr(provider, "agent_stream"):
        native = True

    act = activity.start("agent", content, model)
    try:
        if native and hasattr(provider, "agent_stream"):
            inner = _run_native(app, provider, registry, model, content, approval)
        elif hasattr(provider, "chat_stream"):
            inner = _run_prompted(app, provider, registry, model, content, approval)
        else:
            yield ErrorFrame(
                message="The selected provider can't run the agent.", code="no_agent_provider"
            )
            return
        async for f in inner:
            if act.cancelled.is_set():  # stopped from the System cockpit
                break
            if getattr(f, "type", None) == "token":
                act.on_token()
            yield f
    finally:
        activity.finish(act.id)
