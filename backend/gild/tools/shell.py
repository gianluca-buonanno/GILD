"""Sandboxed shell tool: allowlist + no shell interpreter + cwd jail + scrubbed env + kill-tree.

Safety posture (user-chosen "allowlist + approve each"):
- create_subprocess_exec (NEVER a shell string) — no operator/injection surface.
- executable allowlist (basename) + only native .exe/.com (no .cmd/.bat interpretation).
- cwd pinned to the workspace; secret-like env vars scrubbed.
- timeout + Win32 Job Object (KILL_ON_JOB_CLOSE) kill-tree, with taskkill /F /T as a fallback.
- requires_approval=True -> the agent surfaces each call for explicit approval.
"""

from __future__ import annotations

import asyncio
import os
import re
import shlex
import shutil
import sys
from pathlib import Path

from pydantic import BaseModel, Field

from ..paths import WORKSPACE_DIR
from .base import Tool, ToolContext, ToolResult

_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
_TIMEOUT = 30
_SECRET = re.compile(r"KEY|TOKEN|SECRET|PASSWORD|PASSWD|CRED", re.I)

ALLOWLIST = {
    "git", "python", "python3", "pip", "node", "rg", "findstr",
    "where", "curl", "tree", "go", "cargo", "dotnet", "uv",
}


class ShellArgs(BaseModel):
    command: str = Field(
        description="A single command line. Only allowlisted executables; no shell operators (| & > ; etc.)."
    )


def _scrub_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if not _SECRET.search(k)}


# ── Windows Job Object kill-tree (KILL_ON_JOB_CLOSE) ──────────────────────────
def _make_job():
    import win32job

    job = win32job.CreateJobObject(None, "")
    info = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
    info["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
    return job


def _assign_job(job, pid: int) -> None:
    import win32api
    import win32con
    import win32job

    handle = win32api.OpenProcess(
        win32con.PROCESS_SET_QUOTA | win32con.PROCESS_TERMINATE, False, pid
    )
    try:
        win32job.AssignProcessToJobObject(job, handle)
    finally:
        win32api.CloseHandle(handle)


def _close_job(job) -> None:
    try:
        import win32api

        win32api.CloseHandle(job)  # KILL_ON_JOB_CLOSE -> kills the whole tree
    except Exception:
        pass


async def _taskkill(pid: int) -> None:
    try:
        if sys.platform == "win32":
            p = await asyncio.create_subprocess_exec(
                "taskkill", "/F", "/T", "/PID", str(pid),
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                creationflags=_CREATE_NO_WINDOW,
            )
            await p.communicate()
    except Exception:
        pass


async def _run(args: ShellArgs, ctx: ToolContext) -> ToolResult:
    try:
        parts = [p.strip('"') for p in shlex.split(args.command, posix=False)]
    except ValueError as e:
        return ToolResult(ok=False, error=f"parse error: {e}")
    if not parts:
        return ToolResult(ok=False, error="empty command")

    name = Path(parts[0]).name.lower()
    base = name[:-4] if name.endswith(".exe") else name
    if base not in ALLOWLIST:
        return ToolResult(ok=False, error=f"'{base}' is not on the allowlist {sorted(ALLOWLIST)}")

    exe = shutil.which(parts[0]) or shutil.which(base)
    if not exe:
        return ToolResult(ok=False, error=f"'{base}' not found on PATH")
    if Path(exe).suffix.lower() not in ("", ".exe", ".com"):
        return ToolResult(ok=False, error="only native .exe/.com executables are allowed (no .cmd/.bat)")

    WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        proc = await asyncio.create_subprocess_exec(
            exe, *parts[1:],
            cwd=str(WORKSPACE_DIR), env=_scrub_env(),
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            creationflags=_CREATE_NO_WINDOW,
        )
    except OSError as e:
        return ToolResult(ok=False, error=str(e))

    job = None
    if sys.platform == "win32":
        try:
            job = _make_job()
            _assign_job(job, proc.pid)
        except Exception:
            job = None  # degrade to taskkill-only kill-tree

    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=_TIMEOUT)
    except asyncio.TimeoutError:
        if job is not None:
            _close_job(job)  # kills the tree via KILL_ON_JOB_CLOSE
            job = None
        await _taskkill(proc.pid)
        try:
            proc.kill()
        except Exception:
            pass
        return ToolResult(ok=False, error=f"timed out after {_TIMEOUT}s (process tree killed)")
    finally:
        if job is not None:
            _close_job(job)

    rc = proc.returncode
    text = (out.decode("utf-8", "replace") + err.decode("utf-8", "replace"))[:8000]
    return ToolResult(
        ok=(rc == 0),
        output={"returncode": rc, "stdout_stderr": text},
        error=None if rc == 0 else f"exit code {rc}",
    )


def shell_tools() -> list[Tool]:
    return [
        Tool(
            "shell.run",
            f"Run ONE allowlisted command (no shell operators) in the workspace. "
            f"Allowed: {sorted(ALLOWLIST)}. Sandboxed: workspace cwd, scrubbed env, {_TIMEOUT}s timeout, kill-tree.",
            ShellArgs,
            _run,
            dangerous=True,
            reads_only=False,
            requires_approval=True,
        )
    ]
