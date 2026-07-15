"""Tool tests: fs path resolution + shell execution.

The security boundary for local execution is the per-call approval gate (enforced in the agent
engine) plus the network egress guard (net.py) — NOT a shell allowlist or a workspace jail. The
default posture is permissive so the agent can actually do work; the strict jail/allowlist are
opt-in via GILD_FS_JAIL / GILD_SHELL_STRICT and are exercised here too.
"""

from __future__ import annotations

import pytest

from gild.paths import WORKSPACE_DIR
from gild.tools.base import ToolContext
from gild.tools.fs import FsJailError, fs_tools, resolve_in_workspace
from gild.tools.shell import shell_tools


def test_fs_relative_anchors_to_workspace_absolute_honored():
    inside = resolve_in_workspace("notes/x.txt")
    assert str(inside).lower().startswith(str(WORKSPACE_DIR.resolve()).lower())
    # Absolute paths are honored as-is (a local agent works on the user's real files).
    ab = resolve_in_workspace("C:\\Windows\\system32\\drivers\\etc\\hosts")
    assert str(ab).lower().startswith("c:\\windows")
    # Null bytes are always rejected.
    with pytest.raises(FsJailError):
        resolve_in_workspace("bad\x00name.txt")


def test_fs_jail_env_restores_strict(monkeypatch):
    monkeypatch.setenv("GILD_FS_JAIL", "1")
    for bad in ["../escape.txt", "..\\..\\Windows\\System32", "C:\\Windows\\system32", "/etc/passwd"]:
        with pytest.raises(FsJailError):
            resolve_in_workspace(bad)
    inside = resolve_in_workspace("notes/x.txt")
    assert str(inside).lower().startswith(str(WORKSPACE_DIR.resolve()).lower())


async def test_fs_write_then_read_roundtrip():
    tools = {t.name: t for t in fs_tools()}
    ctx = ToolContext()
    w = await tools["fs.write"].handler(
        tools["fs.write"].args_model(path="t/a.txt", content="hello gild"), ctx
    )
    assert w.ok
    r = await tools["fs.read"].handler(tools["fs.read"].args_model(path="t/a.txt"), ctx)
    assert r.ok and r.output == "hello gild"


async def test_shell_runs_builtin_and_native():
    tool = {t.name: t for t in shell_tools()}["shell.run"]
    ctx = ToolContext()

    # `echo` was previously rejected by the allowlist — the core bug. It must work now.
    res = await tool.handler(tool.args_model(command="echo gild-ok"), ctx)
    assert res.ok and "gild-ok" in res.output["stdout_stderr"]

    # A native tool still works too.
    res2 = await tool.handler(tool.args_model(command="python --version"), ctx)
    assert res2.ok and "Python" in res2.output["stdout_stderr"]


async def test_shell_strict_env_restores_allowlist(monkeypatch):
    monkeypatch.setenv("GILD_SHELL_STRICT", "1")
    tool = {t.name: t for t in shell_tools()}["shell.run"]
    ctx = ToolContext()

    blocked = await tool.handler(tool.args_model(command="echo hello"), ctx)
    assert not blocked.ok and "allowlist" in (blocked.error or "")

    ok = await tool.handler(tool.args_model(command="python --version"), ctx)
    assert ok.ok and "Python" in ok.output["stdout_stderr"]


async def test_shell_timeout_kills(monkeypatch):
    import gild.tools.shell as sh

    monkeypatch.setattr(sh, "_TIMEOUT", 2)
    tool = sh.shell_tools()[0]
    res = await tool.handler(tool.args_model(command='python -c "import time; time.sleep(20)"'), ToolContext())
    assert not res.ok and "timed out" in (res.error or "")
