"""Workspace-jailed filesystem tools.

The jail uses Path.resolve() (which collapses ``..`` AND follows junctions/symlinks) + is_relative_to,
so the classic NTFS junction jailbreak and ``..`` traversal both land outside the workspace and are
rejected. Absolute/drive/UNC inputs are refused up front.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel, Field

from ..paths import WORKSPACE_DIR
from .base import Tool, ToolContext, ToolResult


class FsJailError(Exception):
    pass


def resolve_in_workspace(rel: str) -> Path:
    WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    base = WORKSPACE_DIR.resolve()
    raw = str(rel)
    pp = Path(raw)
    if pp.is_absolute() or pp.drive or raw.startswith(("\\\\", "//")) or "\x00" in raw:
        raise FsJailError("absolute, drive-qualified, or UNC paths are not allowed")
    target = (base / pp).resolve()
    if target != base and not target.is_relative_to(base):
        raise FsJailError("path escapes the workspace")
    return target


class ReadArgs(BaseModel):
    path: str = Field(description="Path relative to the workspace root")


class ListArgs(BaseModel):
    path: str = Field(default=".", description="Directory relative to the workspace root")


class WriteArgs(BaseModel):
    path: str = Field(description="Path relative to the workspace root")
    content: str = Field(description="UTF-8 text content")


_MAX_READ = 200_000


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
    return ToolResult(output={"written": str(p.relative_to(WORKSPACE_DIR.resolve()))})


def fs_tools() -> list[Tool]:
    return [
        Tool("fs.read", "Read a UTF-8 text file from the workspace.", ReadArgs, _read, reads_only=True),
        Tool("fs.list", "List a directory in the workspace.", ListArgs, _list, reads_only=True),
        Tool(
            "fs.write",
            "Write a UTF-8 text file in the workspace (creates parent dirs).",
            WriteArgs,
            _write,
            dangerous=True,
            reads_only=False,
            requires_approval=True,
        ),
    ]
