"""Shell tool for the local agent — runs a command through the platform shell, in the workspace.

Safety posture (local, single-user agent; the human approval click is the real gate):
- requires_approval=True — EVERY command is surfaced to the user for explicit approval before it
  runs (the engine shows the exact command line). That is the security boundary, not an allowlist.
- cwd pinned to the workspace by default; a command may `cd` elsewhere on the user's own machine.
- secret-like env vars (KEY/TOKEN/SECRET/PASSWORD/CRED) are scrubbed from the child environment.
- timeout + Win32 Job Object (KILL_ON_JOB_CLOSE) kill-tree, with taskkill /F /T as a fallback.

This intentionally runs through a REAL shell (PowerShell on Windows, /bin/sh on POSIX) so builtins
(echo, dir, ls, type, cd) AND pipelines work. The previous design (exec-only + a 14-command
allowlist, no operators) rejected almost every task the model tried — e.g. `echo hello` was denied —
which surfaced to the user as "security restrictions block tasks from executing". Egress/privacy is
enforced SEPARATELY at the network boundary (net.py: offline kill-switch + PII redaction), which
this tool never touches, so widening local execution does not widen what can leave the machine.

Set GILD_SHELL_STRICT=1 to restore the old exec-only allowlist posture (opt-in hardening).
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
_TIMEOUT = 120
_SECRET = re.compile(r"KEY|TOKEN|SECRET|PASSWORD|PASSWD|CRED", re.I)

# Opt-in strict mode only: the basename allowlist used when GILD_SHELL_STRICT=1.
STRICT_ALLOWLIST = {
    "git", "python", "python3", "pip", "node", "rg", "findstr",
    "where", "curl", "tree", "go", "cargo", "dotnet", "uv",
}


class ShellArgs(BaseModel):
    command: str = Field(
        description="A shell command line to run in the workspace. Builtins and pipelines are "
        "supported (it runs in PowerShell on Windows, /bin/sh otherwise)."
    )


def _strict() -> bool:
    return bool(os.environ.get("GILD_SHELL_STRICT"))


def _scrub_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if not _SECRET.search(k)}


def _shell_argv(command: str) -> list[str]:
    """Wrap a command line for the platform shell so builtins + pipelines work."""
    if sys.platform == "win32":
        ps = shutil.which("powershell") or shutil.which("pwsh") or (
            r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
        )
        # Force UTF-8 output so captured text decodes cleanly (avoids code-page mojibake).
        wrapped = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " + command
        return [ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", wrapped]
    sh = shutil.which("sh") or "/bin/sh"
    return [sh, "-c", command]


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


def _strict_argv(command: str) -> tuple[list[str] | None, str | None]:
    """Old exec-only allowlist path (GILD_SHELL_STRICT=1): resolve one allowlisted native exe."""
    try:
        parts = [p.strip('"') for p in shlex.split(command, posix=False)]
    except ValueError as e:
        return None, f"parse error: {e}"
    if not parts:
        return None, "empty command"
    name = Path(parts[0]).name.lower()
    base = name[:-4] if name.endswith(".exe") else name
    if base not in STRICT_ALLOWLIST:
        return None, f"'{base}' is not on the allowlist {sorted(STRICT_ALLOWLIST)}"
    exe = shutil.which(parts[0]) or shutil.which(base)
    if not exe:
        return None, f"'{base}' not found on PATH"
    if Path(exe).suffix.lower() not in ("", ".exe", ".com"):
        return None, "only native .exe/.com executables are allowed (no .cmd/.bat)"
    return [exe, *parts[1:]], None


async def _run(args: ShellArgs, ctx: ToolContext) -> ToolResult:
    command = args.command.strip()
    if not command:
        return ToolResult(ok=False, error="empty command")

    if _strict():
        argv, err = _strict_argv(command)
        if err:
            return ToolResult(ok=False, error=err)
    else:
        argv = _shell_argv(command)
    if not argv:
        return ToolResult(ok=False, error="could not build a runnable command")

    WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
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
            "Run a shell command in the agent workspace and return its combined stdout/stderr. "
            "Builtins and pipelines are supported (PowerShell on Windows, /bin/sh otherwise). "
            f"Sandboxed: workspace cwd, scrubbed env, {_TIMEOUT}s timeout, kill-tree. "
            "Each call requires your explicit approval before it runs.",
            ShellArgs,
            _run,
            dangerous=True,
            reads_only=False,
            requires_approval=True,
        )
    ]
