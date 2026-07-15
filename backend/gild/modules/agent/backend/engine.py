"""The GILD agent engine — a bounded, steerable, context-budgeted tool loop.

One loop serves both tool-calling tiers (native Ollama `tools` API and the prompted
JSON-protocol fallback) and streams the same typed SSE frames. What it fixes/adds over v1:

- Context budgeting: `num_ctx` is always set (threaded from the UI like chat, default 8192),
  tool results are CAPPED before entering history, and the window is re-fit each step so the
  system prompt can never be silently evicted (the root cause of multilingual/gibberish runs).
- Mid-run steering: user messages dropped into `params.steer` are injected at step boundaries.
- Subagents: an `agent.delegate(task, model?)` tool runs a depth-limited child loop (same
  sandboxes, same approval gate); its frames stream tagged with the delegate call id.
- Wrap-up turn: hitting the step limit asks the model for a final answer instead of dying.
- Prompted-tier repair: one corrective bounce when a reply looks like a failed tool call.
- Approval 2.0: plain-English summaries + risk levels; "always allow this tool for this run".
- Vitals: step counter + context-window usage streamed as `vitals` frames.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import orjson

from gild.config import get_settings
from gild.db.base import new_ulid
from gild.kernel.activity import Activity
from gild.providers.base import ChatMessage, ChatRequest
from gild.streaming.schema import (
    ApprovalRequestFrame,
    DoneFrame,
    ErrorFrame,
    Frame,
    ProgressFrame,
    ToolCallFrame,
    ToolResultFrame,
    VitalsFrame,
)
from gild.tools.base import ToolContext, ToolResult

settings = get_settings()

MAX_STEPS = 12
CHILD_MAX_STEPS = 6
DEFAULT_NUM_CTX = 8192
_APPROVAL_TIMEOUT = 120
_HISTORY_RESULT_CAP = 4000  # chars of a tool result fed back into the model
_UI_RESULT_CAP = 20000  # chars of a tool result sent to / persisted for the UI
_CTX_HEADROOM_TOKENS = 768  # generation room reserved inside num_ctx

DELEGATE_TOOL = "agent.delegate"
DELEGATE_DESC = (
    "Delegate ONE self-contained subtask to a subagent that has the same tools and reports "
    "back with its result. Give it a complete brief (it can't see this conversation). "
    "Optionally name a smaller/faster installed model to run it."
)

_LANGUAGE_PIN = (
    " Always respond in the language the user's request is written in (English unless it is "
    "clearly another language). Format your final answer as clear markdown."
)

SYSTEM = (
    "You are GILD — a local AI agent running entirely on the user's own machine. You can call tools "
    "to get real information and take actions; tool results are returned to you. Rules: plan briefly, "
    "then call the most useful tool(s); NEVER fabricate tool output or file contents. Prefer "
    "memory.recall to load relevant context about the user before answering, and memory.write to save "
    "durable facts or preferences you learn. Some tools (file writes, shell) require the user's "
    "approval — call them normally and the user will approve or deny. If the task might match a saved "
    "procedure, call skills.list (with a short query) and skills.get to follow its steps. The user may "
    "send updates mid-task (marked [User update]) — incorporate them immediately. When you have enough "
    "information, stop calling tools and give a clear, concise final answer." + _LANGUAGE_PIN
)

PROMPTED_SYSTEM = (
    "You are GILD — a local AI agent on the user's own machine. You can use tools to get real "
    "information and take actions. To call a tool, reply with ONLY a single fenced code block and "
    "nothing else:\n"
    '```json\n{"tool": "<tool_name>", "args": {"<arg>": "<value>"}}\n```\n'
    "You then receive the tool's result and may call another tool or answer. When you have enough "
    "information, reply normally with your final answer and NO code block. NEVER fabricate tool "
    "results or file contents. Prefer memory.recall to load context about the user first, and "
    "memory.write to save durable facts. Some tools (file writes, shell) require the user's approval "
    "— call them normally and the user will approve or deny. The user may send updates mid-task "
    "(marked [User update]) — incorporate them immediately." + _LANGUAGE_PIN
)


@dataclass
class EngineParams:
    """Everything one run needs. `steer` may be fed from another task at any time."""

    app: Any
    model: str
    content: str
    approval: str = "interactive"  # interactive | auto_approve | auto_deny
    options: dict = field(default_factory=dict)
    act: Activity | None = None  # cancellation + token metering (shared with subagents)
    steer: asyncio.Queue | None = None  # user steering inbox (top-level runs only)
    seed_messages: list[dict] | None = None  # follow-up context (prior run summary)
    depth: int = 0
    max_steps: int = MAX_STEPS
    allowed: set[str] = field(default_factory=set)  # per-run "always allow" tool names
    owner: str = ""  # run id (or activity id) that owns this run's pending approvals
    out: dict = field(default_factory=dict)  # engine writes {"answer": str} here


# ── Approval gate (approve-each; futures resolved by POST /approve) ───────────
# call_id -> (future resolving to (approved, always), tool_name, owner run/act id)
_pending: dict[str, tuple[asyncio.Future, str, str]] = {}


def resolve_approval(call_id: str, approved: bool, always: bool = False) -> bool:
    entry = _pending.get(call_id)
    if entry and not entry[0].done():
        entry[0].set_result((bool(approved), bool(always)))
        return True
    return False


def pending_approvals() -> list[str]:
    return list(_pending.keys())


def deny_pending(owner: str) -> None:
    """Deny this OWNER's waiting approvals (on cancel) — other runs are untouched."""
    for fut, _name, own in _pending.values():
        if own == owner and not fut.done():
            fut.set_result((False, False))


async def _wait_approval(call_id: str, tool_name: str, owner: str) -> tuple[bool, bool]:
    loop = asyncio.get_event_loop()
    fut: asyncio.Future = loop.create_future()
    _pending[call_id] = (fut, tool_name, owner)
    try:
        return await asyncio.wait_for(fut, _APPROVAL_TIMEOUT)
    except asyncio.TimeoutError:
        return False, False
    finally:
        _pending.pop(call_id, None)


def _action_summary(name: str, args: dict) -> tuple[str, str]:
    """Approval 2.0: (plain-English summary, risk level) for a pending tool call."""
    try:
        if name == "fs.write":
            content = str(args.get("content", ""))
            return f"Write {len(content):,} characters to workspace file “{args.get('path', '?')}”", "medium"
        if name == "shell.run":
            return f"Run shell command: {str(args.get('command') or args.get('cmd') or '?')[:160]}", "high"
        if name.startswith("mcp."):
            return f"Call external (MCP) tool “{name}” — leaves GILD's sandbox", "high"
        return f"Run “{name}” with the arguments shown", "medium"
    except Exception:  # noqa: BLE001 — a summary must never break the gate
        return f"Run “{name}”", "medium"


# ── Context budgeting ──────────────────────────────────────────────────────────
def _est_tokens(messages: list[dict]) -> int:
    total = 0
    for m in messages:
        try:
            total += len(orjson.dumps(m)) // 4 + 4
        except Exception:  # noqa: BLE001
            total += len(str(m)) // 4 + 4
    return total


_ELIDE_MARKER = "[Earlier steps elided to fit the context window.]"


def _fit_context(messages: list[dict], budget_tokens: int) -> None:
    """Shrink history in place so the system prompt is never evicted by the server.

    Protects messages[0] (system) and messages[1] (the task). Older tool feedback gets
    truncated first; if still over budget, the oldest middle messages are dropped (as whole
    tool GROUPS in native mode, so a role='tool' result is never orphaned) behind a single
    elision marker. Every drop pass strictly shrinks the list, so it always terminates."""
    if _est_tokens(messages) <= budget_tokens or len(messages) <= 3:
        return
    for m in messages[2:-2]:
        if _est_tokens(messages) <= budget_tokens:
            return
        content = m.get("content") or ""
        if isinstance(content, str) and len(content) > 700:
            m["content"] = content[:500] + "\n…[elided to fit the context window]"

    have_marker = len(messages) > 2 and messages[2].get("content") == _ELIDE_MARKER
    while _est_tokens(messages) > budget_tokens:
        idx = 3 if have_marker else 2
        if idx >= len(messages) - 4:  # never touch the last 4 messages
            return
        dropped = messages.pop(idx)
        # native mode: an assistant tool_calls message owns the tool results after it —
        # drop the whole group so the provider never sees an orphaned role='tool' message.
        if dropped.get("tool_calls"):
            while idx < len(messages) - 4 and messages[idx].get("role") == "tool":
                messages.pop(idx)
        elif dropped.get("role") == "tool":
            while idx < len(messages) - 4 and messages[idx].get("role") == "tool":
                messages.pop(idx)
        if not have_marker:
            messages.insert(2, {"role": "user", "content": _ELIDE_MARKER})
            have_marker = True


def _cap(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    keep_tail = min(600, limit // 5)
    return (
        text[: limit - keep_tail]
        + f"\n…[truncated {len(text) - limit:,} chars]…\n"
        + text[-keep_tail:]
    )


# ── Tool plumbing ──────────────────────────────────────────────────────────────
def _ollama_tools(registry: Any, include_delegate: bool) -> list[dict]:
    out = [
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
    if include_delegate:
        out.append(
            {
                "type": "function",
                "function": {
                    "name": DELEGATE_TOOL,
                    "description": DELEGATE_DESC,
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "task": {"type": "string", "description": "Complete, self-contained subtask brief"},
                            "model": {"type": "string", "description": "Optional installed model id to run it"},
                        },
                        "required": ["task"],
                    },
                },
            }
        )
    return out


def _tool_manual(registry: Any, include_delegate: bool) -> str:
    lines = []
    for t in registry.all():
        schema = t.parameters_schema or t.args_model.model_json_schema()
        props = schema.get("properties", {}) if isinstance(schema, dict) else {}
        args = ", ".join(props.keys()) or "no args"
        lines.append(f"- {t.name}({args}): {t.description}")
    if include_delegate:
        lines.append(f"- {DELEGATE_TOOL}(task, model): {DELEGATE_DESC}")
    return "\n".join(lines)


def _json_objects(text: str) -> list[str]:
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


def _looks_like_call_attempt(text: str) -> bool:
    t = text.strip()
    return '"tool"' in t or '"action"' in t or "Action:" in t or t.startswith("{")


async def _dispatch(app: Any, tool: Any, args: dict) -> ToolResult:
    try:
        parsed = tool.args_model(**(args or {}))
    except Exception as e:  # noqa: BLE001 — enriched so a small model can self-correct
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


def _append_result(messages: list[dict], name: str, out: Any, native: bool) -> None:
    payload = out if isinstance(out, str) else orjson.dumps(out).decode()
    payload = _cap(payload, _HISTORY_RESULT_CAP)  # NEVER let one result flood the window
    if native:
        messages.append({"role": "tool", "name": name, "content": payload})
    else:
        messages.append({"role": "user", "content": f"Tool result for {name}:\n{payload}"})


def _ui_result(out: Any) -> Any:
    if isinstance(out, str) and len(out) > _UI_RESULT_CAP:
        return out[:_UI_RESULT_CAP] + f"\n…[truncated {len(out) - _UI_RESULT_CAP:,} chars]"
    return out


async def _do_call(
    params: EngineParams,
    registry: Any,
    name: str,
    args: dict,
    call_id: str,
    messages: list[dict],
    native: bool,
    tag: str | None,
) -> AsyncIterator[Frame]:
    """Run one tool call honoring the approval policy + the per-run always-allow set."""
    tool = registry.get(name)
    if tool is None:
        yield ToolResultFrame(id=call_id, error=f"unknown tool '{name}'", agent=tag)
        _append_result(messages, name, {"error": f"unknown tool '{name}'"}, native)
        return

    if tool.requires_approval and name not in params.allowed:
        if params.approval == "auto_approve":
            approved = True
        elif params.approval == "auto_deny":
            approved = False
        else:  # interactive
            summary, risk = _action_summary(name, args)
            yield ApprovalRequestFrame(
                call_id=call_id, name=name, args=args, summary=summary, risk=risk, agent=tag
            )
            approved, always = await _wait_approval(call_id, name, params.owner)
            if approved and always:
                params.allowed.add(name)
        if approved:
            result = await _dispatch(params.app, tool, args)
        else:
            denied = (
                "denied by user" if params.approval == "interactive" else "denied (unattended scheduled run)"
            )
            result = ToolResult(ok=False, error=denied)
    else:
        result = await _dispatch(params.app, tool, args)

    out = result.output if result.ok else {"error": result.error}
    yield ToolResultFrame(
        id=call_id, result=_ui_result(out), error=None if result.ok else result.error, agent=tag
    )
    _append_result(messages, name, out, native)


# ── Subagent delegation ────────────────────────────────────────────────────────
async def _run_delegate(
    params: EngineParams, call_id: str, args: dict, messages: list[dict], native: bool
) -> AsyncIterator[Frame]:
    task = str(args.get("task") or "").strip()
    if not task:
        yield ToolResultFrame(id=call_id, error="delegate needs a 'task'", agent=None)
        _append_result(messages, DELEGATE_TOOL, {"error": "delegate needs a 'task'"}, native)
        return

    sub_model = str(args.get("model") or "").strip() or params.model
    child = EngineParams(
        app=params.app,
        model=sub_model,
        content=task,
        approval=params.approval,
        options=dict(params.options),
        act=params.act,  # shared: cancelling the run cancels the subagent too
        steer=None,
        depth=params.depth + 1,
        max_steps=CHILD_MAX_STEPS,
        # SECURITY: a fresh set — the parent's "always allow" must NOT extend to a subagent
        # whose brief may be influenced by fetched/injected content. Its dangerous calls re-gate.
        allowed=set(),
        owner=params.owner,
    )
    yield ProgressFrame(status=f"Subagent started ({sub_model}): {task[:80]}", agent=call_id)
    async for f in run_engine(child):
        if getattr(f, "type", None) == "done":
            continue  # the child's completion is reported via the tool result below
        if hasattr(f, "agent") and getattr(f, "agent", None) is None:
            f = f.model_copy(update={"agent": call_id})
        yield f
    answer = child.out.get("answer", "") or "(subagent produced no answer)"
    yield ToolResultFrame(id=call_id, result=_ui_result(answer), agent=None)
    _append_result(messages, DELEGATE_TOOL, answer, native)


# ── The engine loop (both tiers) ───────────────────────────────────────────────
def _drain_steering(params: EngineParams, messages: list[dict]) -> list[str]:
    texts: list[str] = []
    q = params.steer
    if q is None:
        return texts
    while True:
        try:
            texts.append(str(q.get_nowait()))
        except asyncio.QueueEmpty:
            break
    for t in texts:
        messages.append({"role": "user", "content": f"[User update — incorporate immediately]: {t}"})
    return texts


def _cancelled(params: EngineParams) -> bool:
    return params.act is not None and params.act.cancelled.is_set()


async def run_engine(params: EngineParams) -> AsyncIterator[Frame]:  # noqa: C901 — the loop
    """The agent loop. Yields frames; stashes the final answer in params.out['answer']."""
    app = params.app
    registry = app.state.tools
    provider = app.state.providers.get("ollama") or app.state.providers.default()
    if provider is None:
        yield ErrorFrame(message="No model provider available.", code="no_provider")
        return

    model = params.model or settings.default_model
    params.model = model
    options = {"temperature": 0.2, **(params.options or {})}
    try:  # options are client-supplied — coerce, never crash the run on a bad value
        num_ctx = int(options.get("num_ctx") or DEFAULT_NUM_CTX)
        if num_ctx < 1024:
            num_ctx = DEFAULT_NUM_CTX
    except (TypeError, ValueError):
        num_ctx = DEFAULT_NUM_CTX
    options["num_ctx"] = num_ctx
    budget = max(1024, num_ctx - _CTX_HEADROOM_TOKENS)

    native = False
    if hasattr(provider, "supports_tools"):
        try:
            native = await provider.supports_tools(model)
        except Exception:  # noqa: BLE001
            native = hasattr(provider, "agent_stream")
    elif hasattr(provider, "agent_stream"):
        native = True
    native = native and hasattr(provider, "agent_stream")

    include_delegate = params.depth == 0
    valid = {t.name for t in registry.all()}
    if include_delegate:
        valid.add(DELEGATE_TOOL)

    if native:
        tools = _ollama_tools(registry, include_delegate)
        messages: list[dict] = [{"role": "system", "content": SYSTEM}]
    else:
        system = PROMPTED_SYSTEM + "\n\nAvailable tools:\n" + _tool_manual(registry, include_delegate)
        messages = [{"role": "system", "content": system}]
        if params.depth == 0:
            yield ProgressFrame(status="Compatibility mode — this model has no native tool-calling.")

    for seed in params.seed_messages or []:
        messages.append(seed)
    messages.append({"role": "user", "content": params.content})

    tag = None  # frames from this level are untagged; delegate children get tagged
    last_text = ""
    step = 0
    retry_left = 1

    async def _generate() -> AsyncIterator[Frame]:
        if native:
            async for f in provider.agent_stream(model, messages, tools, options):
                yield f
        else:
            req = ChatRequest(
                model=model,
                messages=[ChatMessage(role=m["role"], content=m.get("content") or "") for m in messages],
                options=options,
            )
            async for f in provider.chat_stream(req):
                yield f

    while step < params.max_steps:
        step += 1
        if _cancelled(params):
            return
        _drain_steering(params, messages)
        _fit_context(messages, budget)
        if params.depth == 0:
            yield VitalsFrame(
                step=step, max_steps=params.max_steps, ctx_tokens=_est_tokens(messages),
                ctx_budget=num_ctx, model=model,
            )

        calls: list[ToolCallFrame] = []
        acc: list[str] = []
        async for frame in _generate():
            if _cancelled(params):
                return
            ftype = getattr(frame, "type", None)
            if ftype == "token":
                acc.append(frame.content)
                if params.act is not None:
                    params.act.on_token()
                yield frame
            elif ftype == "tool_call":
                calls.append(frame)
                yield frame
            elif ftype == "usage":
                if params.depth == 0 and frame.prompt_tokens:
                    yield VitalsFrame(
                        step=step, max_steps=params.max_steps, ctx_tokens=frame.prompt_tokens,
                        ctx_budget=num_ctx, model=model,
                    )
            elif ftype == "error":
                yield frame
                return

        text = "".join(acc)
        if text.strip():
            last_text = text

        if native:
            if not calls:
                # Small models sometimes emit a fake tool-call as TEXT instead of using the
                # tools API — bounce once for a real call or a plain answer.
                if _looks_like_call_attempt(text) and retry_left > 0:
                    retry_left -= 1
                    step -= 1
                    messages.append({"role": "assistant", "content": text})
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "That looked like a tool call written as text — it did NOT run. "
                                "Either call a real tool properly, or give your final answer in "
                                "plain language with no JSON."
                            ),
                        }
                    )
                    yield ProgressFrame(status="Model wrote a tool call as text — asking it to retry.")
                    continue
                params.out["answer"] = last_text
                yield DoneFrame(model=model)
                return
            messages.append(
                {
                    "role": "assistant",
                    "content": text,
                    "tool_calls": [{"function": {"name": c.name, "arguments": c.args}} for c in calls],
                }
            )
            for c in calls:
                if _cancelled(params):
                    return
                if c.name == DELEGATE_TOOL:
                    if params.depth == 0:
                        async for f in _run_delegate(params, c.id, c.args, messages, native=True):
                            yield f
                    else:
                        yield ToolResultFrame(id=c.id, error="subagents can't spawn subagents")
                        _append_result(messages, c.name, {"error": "delegation depth limit"}, True)
                else:
                    async for f in _do_call(params, registry, c.name, c.args, c.id, messages, True, tag):
                        yield f
        else:
            call = _parse_tool_call(text, valid)
            if call is None:
                if _looks_like_call_attempt(text) and retry_left > 0:
                    retry_left -= 1
                    step -= 1  # a repair bounce doesn't consume a step
                    messages.append({"role": "assistant", "content": text})
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Your reply was not a valid tool call. Reply with ONLY "
                                '```json\n{"tool": "<tool_name>", "args": {...}}\n``` '
                                "to call a tool, or plain text (no braces) for your final answer."
                            ),
                        }
                    )
                    yield ProgressFrame(status="Model output wasn't a valid tool call — asking it to retry.")
                    continue
                params.out["answer"] = last_text
                yield DoneFrame(model=model)
                return
            name, args = call
            messages.append({"role": "assistant", "content": text})
            call_id = new_ulid()
            yield ToolCallFrame(id=call_id, name=name, args=args)
            if name == DELEGATE_TOOL:
                if params.depth == 0:
                    async for f in _run_delegate(params, call_id, args, messages, native=False):
                        yield f
                else:
                    yield ToolResultFrame(id=call_id, error="subagents can't spawn subagents")
                    _append_result(messages, name, {"error": "delegation depth limit"}, False)
            else:
                async for f in _do_call(params, registry, name, args, call_id, messages, False, tag):
                    yield f

    # Step limit reached — one wrap-up turn with tools disabled, instead of a silent stop.
    if _cancelled(params):
        return
    yield ProgressFrame(status="Step limit reached — asking for a final answer.")
    messages.append(
        {
            "role": "user",
            "content": (
                "[System] Step limit reached. Do NOT call any more tools. Give your best final "
                "answer now from what you already know and found."
            ),
        }
    )
    _fit_context(messages, budget)
    acc2: list[str] = []
    req = ChatRequest(
        model=model,
        messages=[ChatMessage(role=m["role"], content=m.get("content") or "") for m in messages],
        options=options,
    )
    async for frame in provider.chat_stream(req):
        if _cancelled(params):
            return
        if frame.type == "token":
            acc2.append(frame.content)
            if params.act is not None:
                params.act.on_token()
            yield frame
        elif frame.type == "error":
            yield frame
            return
    params.out["answer"] = "".join(acc2).strip() or last_text
    yield DoneFrame(model=model)
