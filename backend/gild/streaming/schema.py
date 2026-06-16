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


class ToolCallFrame(BaseModel):
    type: Literal["tool_call"] = "tool_call"
    id: str
    name: str
    args: dict[str, Any] = {}


class ToolResultFrame(BaseModel):
    type: Literal["tool_result"] = "tool_result"
    id: str
    result: Any = None
    error: str | None = None


class UsageFrame(BaseModel):
    type: Literal["usage"] = "usage"
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_duration_ms: float | None = None


class ErrorFrame(BaseModel):
    type: Literal["error"] = "error"
    message: str
    code: str | None = None


class DoneFrame(BaseModel):
    type: Literal["done"] = "done"
    session_id: str | None = None
    message_id: str | None = None


Frame = (
    TokenFrame | ToolCallFrame | ToolResultFrame | UsageFrame | ErrorFrame | DoneFrame
)
