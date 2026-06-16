"""Security-critical tool tests: fs workspace jail + shell allowlist."""

from __future__ import annotations

import pytest

from gild.paths import WORKSPACE_DIR
from gild.tools.base import ToolContext
from gild.tools.fs import FsJailError, fs_tools, resolve_in_workspace
from gild.tools.shell import shell_tools


def test_fs_jail_blocks_escape_and_absolute():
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


async def test_shell_allowlist_blocks_then_runs():
    tool = {t.name: t for t in shell_tools()}["shell.run"]
    ctx = ToolContext()

    blocked = await tool.handler(tool.args_model(command="rm -rf /"), ctx)
    assert not blocked.ok and "allowlist" in (blocked.error or "")

    ok = await tool.handler(tool.args_model(command="python --version"), ctx)
    assert ok.ok and "Python" in ok.output["stdout_stderr"]


async def test_shell_timeout_kills(monkeypatch):
    import gild.tools.shell as sh

    monkeypatch.setattr(sh, "_TIMEOUT", 2)
    tool = sh.shell_tools()[0]
    res = await tool.handler(tool.args_model(command='python -c "import time; time.sleep(20)"'), ToolContext())
    assert not res.ok and "timed out" in (res.error or "")
