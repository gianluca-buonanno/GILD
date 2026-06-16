"""Tool-using scheduled agents: auto-deny (default) blocks dangerous tools; auto-approve runs them."""

from __future__ import annotations

import types

from pydantic import BaseModel

from gild.db.engine import SessionLocal
from gild.db.migrate import init_db
from gild.modules.tasks.backend import service as tasks
from gild.modules.tasks.backend.models import ScheduledTask
from gild.streaming.schema import TokenFrame
from gild.tools.base import Tool, ToolResult


def _registry(calls: list[str]):
    class WArgs(BaseModel):
        path: str

    async def handler(args: WArgs, ctx) -> ToolResult:
        calls.append(args.path)
        return ToolResult(output={"wrote": args.path})

    tool = Tool(
        "danger.write", "Write a file.", WArgs, handler,
        dangerous=True, reads_only=False, requires_approval=True,
    )

    class Reg:
        def all(self):
            return [tool]

        def get(self, n):
            return tool if n == "danger.write" else None

    return Reg()


def _fake_app(registry):
    class Prov:
        id = "ollama"

        async def supports_tools(self, model):
            return False  # force the prompted tier

        async def chat_stream(self, req):
            last = req.messages[-1].content
            if "Tool result for danger.write" in last:
                yield TokenFrame(content="Done.")
            else:
                yield TokenFrame(content='```json\n{"tool": "danger.write", "args": {"path": "x"}}\n```')

    class Provs:
        def get(self, _):
            return Prov()

        def default(self):
            return Prov()

    return types.SimpleNamespace(state=types.SimpleNamespace(providers=Provs(), tools=registry))


async def _make_task(mode: str, auto_approve: bool) -> str:
    async with SessionLocal() as db:
        t = ScheduledTask(title="t", prompt="write x", mode=mode, auto_approve=auto_approve)
        db.add(t)
        await db.commit()
        await db.refresh(t)
        return t.id


async def test_scheduled_agent_auto_deny_blocks_dangerous_tool():
    await init_db()
    calls: list[str] = []
    app = _fake_app(_registry(calls))
    tid = await _make_task("agent", auto_approve=False)
    result = await tasks.run_task(app, tid)
    assert calls == []  # dangerous tool was NOT executed unattended
    assert "danger.write" in result  # but the agent did attempt it (recorded)
    await tasks.delete_task(app, tid)


async def test_scheduled_agent_auto_approve_runs_tool():
    await init_db()
    calls: list[str] = []
    app = _fake_app(_registry(calls))
    tid = await _make_task("agent", auto_approve=True)
    await tasks.run_task(app, tid)
    assert calls == ["x"]  # dangerous tool executed under explicit auto-approve
    await tasks.delete_task(app, tid)
