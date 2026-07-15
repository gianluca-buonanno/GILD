"""Filesystem tools for the local agent.

Path handling: a RELATIVE path is anchored to the agent workspace; an ABSOLUTE / drive-qualified /
UNC path is honored as given, because the models overwhelmingly emit absolute Windows paths and a
local agent is expected to work on the user's real files. ``fs.write`` is approval-gated (the user
sees and approves the exact target before anything is written); ``fs.read``/``fs.list`` are
read-only. Privacy of anything LEAVING the machine is enforced separately at the network boundary
(net.py), not by confining local reads.

Set GILD_FS_JAIL=1 to restore the strict workspace jail (reject absolute/UNC/escaping paths) —
opt-in hardening. Path.resolve() is always applied, so ``..`` and NTFS junctions are normalized
(and, under the jail, kept inside the workspace).
"""

from __future__ import annotations

import os
from pathlib import Path

from pydantic import BaseModel, Field

from ..paths import WORKSPACE_DIR
from .base import Tool, ToolContext, ToolResult


class FsJailError(Exception):
    pass


def _jail() -> bool:
    return bool(os.environ.get("GILD_FS_JAIL"))


def resolve_in_workspace(rel: str) -> Path:
    """Resolve a tool path. Relative -> workspace; absolute -> as given (unless GILD_FS_JAIL=1)."""
    WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    base = WORKSPACE_DIR.resolve()
    raw = str(rel)
    if "\x00" in raw:
        raise FsJailError("invalid path")
    pp = Path(raw)
    is_abs = pp.is_absolute() or bool(pp.drive) or raw.startswith(("\\\\", "//"))

    if _jail():
        if is_abs:
            raise FsJailError("absolute, drive-qualified, or UNC paths are not allowed")
        target = (base / pp).resolve()
        if target != base and not target.is_relative_to(base):
            raise FsJailError("path escapes the workspace")
        return target

    # Default (permissive, local machine): honor absolute paths; anchor relative ones to workspace.
    return pp.resolve() if is_abs else (base / pp).resolve()


class ReadArgs(BaseModel):
    path: str = Field(description="Path to a file (relative to the workspace, or an absolute path)")


class ListArgs(BaseModel):
    path: str = Field(default=".", description="Directory (relative to the workspace, or absolute)")


class WriteArgs(BaseModel):
    path: str = Field(description="Path to a file (relative to the workspace, or an absolute path)")
    content: str = Field(description="UTF-8 text content")


_MAX_READ = 200_000


def _rel_or_abs(p: Path) -> str:
    try:
        return str(p.relative_to(WORKSPACE_DIR.resolve()))
    except ValueError:
        return str(p)


async def _read(args: ReadArgs, ctx: ToolContext) -> ToolResult:
    try:
        p = resolve_in_workspace(args.path)
    except FsJailError as e:
        return ToolResult(ok=False, error=str(e))
    if not p.is_file():
        return ToolResult(ok=False, error="not a file")
    return ToolResult(output=p.read_text("utf-8", "replace")[:_MAX_READ])


async def _list(args: ListArgs, ctx: ToolContext) -> ToolResult:
    try:
        p = resolve_in_workspace(args.path)
    except FsJailError as e:
        return ToolResult(ok=False, error=str(e))
    if not p.is_dir():
        return ToolResult(ok=False, error="not a directory")
    items = [{"name": c.name, "type": "dir" if c.is_dir() else "file"} for c in sorted(p.iterdir())]
    return ToolResult(output=items)


async def _write(args: WriteArgs, ctx: ToolContext) -> ToolResult:
    try:
        p = resolve_in_workspace(args.path)
    except FsJailError as e:
        return ToolResult(ok=False, error=str(e))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(args.content, "utf-8")
    return ToolResult(output={"written": _rel_or_abs(p)})


def fs_tools() -> list[Tool]:
    return [
        Tool("fs.read", "Read a UTF-8 text file (workspace-relative or absolute path).", ReadArgs, _read, reads_only=True),
        Tool("fs.list", "List a directory (workspace-relative or absolute path).", ListArgs, _list, reads_only=True),
        Tool(
            "fs.write",
            "Write a UTF-8 text file (workspace-relative or absolute path; creates parent dirs). "
            "Requires your approval before writing.",
            WriteArgs,
            _write,
            dangerous=True,
            reads_only=False,
            requires_approval=True,
        ),
    ]
