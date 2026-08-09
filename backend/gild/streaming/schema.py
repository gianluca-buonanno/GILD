"""The ONE typed event taxonomy carried over every server->client stream.

A single discriminated union is the source of truth (mirrored on the TS side). Phase 1
uses token/usage/error/done; tool_call/tool_result are defined now so the agent (Phase 3)
streams over the same channel without changing the contract.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel


class TokenFrame(BaseModel):
    type: Literal["token"] = "token"
    content: str
    # Set when the token belongs to a SUBAGENT stream (the delegate call id); None = main agent.
    agent: str | None = None


class ToolCallFrame(BaseModel):
    type: Literal["tool_call"] = "tool_call"
    id: str
    name: str
    args: dict[str, Any] = {}
    agent: str | None = None


class ToolResultFrame(BaseModel):
    type: Literal["tool_result"] = "tool_result"
    id: str
    result: Any = None
    error: str | None = None
    agent: str | None = None


class UsageFrame(BaseModel):
    type: Literal["usage"] = "usage"
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_duration_ms: float | None = None


class ProgressFrame(BaseModel):
    """Long-operation progress (model pulls, deep-research steps, batch jobs)."""

    type: Literal["progress"] = "progress"
    status: str = ""
    completed: int | None = None
    total: int | None = None
    percent: float | None = None
    agent: str | None = None


class VitalsFrame(BaseModel):
    """Agent run telemetry: step counter + context-window budget (the live 'vitals HUD')."""

    type: Literal["vitals"] = "vitals"
    step: int = 0
    max_steps: int = 0
    ctx_tokens: int | None = None  # estimated/actual prompt tokens in the window
    ctx_budget: int | None = None  # num_ctx the run is using
    model: str | None = None


class ApprovalRequestFrame(BaseModel):
    """Agent pauses for the user to approve a dangerous tool call (approve-each gate)."""

    type: Literal["approval_request"] = "approval_request"
    call_id: str
    name: str
    args: dict[str, Any] = {}
    # Approval 2.0: a plain-English one-liner of what will happen + a coarse risk level.
    summary: str | None = None
    risk: str | None = None  # "low" | "medium" | "high"
    agent: str | None = None


class SourcesFrame(BaseModel):
    """Numbered excerpts backing the answer that follows (chat attachments, document ask), so the
    client can map the model's inline [1]/[2] markers back to real files."""

    type: Literal["sources"] = "sources"
    sources: list[dict[str, Any]] = []
    agent: str | None = None


class ErrorFrame(BaseModel):
    type: Literal["error"] = "error"
    message: str
    code: str | None = None
    agent: str | None = None


class DoneFrame(BaseModel):
    type: Literal["done"] = "done"
    session_id: str | None = None
    message_id: str | None = None
    model: str | None = None


Frame = (
    TokenFrame
    | ToolCallFrame
    | ToolResultFrame
    | UsageFrame
    | ProgressFrame
    | VitalsFrame
    | ApprovalRequestFrame
    | SourcesFrame
    | ErrorFrame
    | DoneFrame
)
