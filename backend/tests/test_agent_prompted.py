"""Tier-B/C prompted tool-calling: the tolerant parser + the end-to-end prompted loop."""

from __future__ import annotations

import types

from pydantic import BaseModel

from gild.modules.agent.backend import engine, service
from gild.streaming.schema import TokenFrame
from gild.tools.base import Tool, ToolResult


def test_parse_fenced_json():
    valid = {"fs.read", "memory.recall"}
    text = 'Sure, let me read it.\n```json\n{"tool": "fs.read", "args": {"path": "a.txt"}}\n```'
    assert engine._parse_tool_call(text, valid) == ("fs.read", {"path": "a.txt"})


def test_parse_bare_json_and_arguments_key():
    valid = {"memory.recall"}
    text = 'thinking... {"name": "memory.recall", "arguments": {"query": "x"}} done'
    assert engine._parse_tool_call(text, valid) == ("memory.recall", {"query": "x"})


def test_parse_react():
    valid = {"web.search"}
    text = 'Thought: I should search.\nAction: web.search\nAction Input: {"query": "cats"}'
    assert engine._parse_tool_call(text, valid) == ("web.search", {"query": "cats"})


def test_parse_none_for_plain_answer():
    assert engine._parse_tool_call("The answer is 42.", {"fs.read"}) is None


def test_parse_ignores_unknown_tool():
    # Incidental JSON that names a non-registered tool must NOT be treated as a call.
    assert engine._parse_tool_call('{"tool": "rm_rf", "args": {}}', {"fs.read"}) is None


async def test_prompted_loop_end_to_end():
    """A non-native model: emits a JSON tool call, gets the result, then answers."""

    class EchoArgs(BaseModel):
        text: str

    async def echo(args: EchoArgs, ctx) -> ToolResult:
        return ToolResult(output={"echoed": args.text})

    tool = Tool("echo", "Echo text back.", EchoArgs, echo)

    class Reg:
        def all(self):
            return [tool]

        def get(self, name):
            return tool if name == "echo" else None

    class Prov:
        id = "ollama"

        async def supports_tools(self, model):
            return False  # forces the prompted (Tier B/C) path

        async def chat_stream(self, req):
            last = req.messages[-1].content
            if "Tool result for echo" in last:
                yield TokenFrame(content="All finished — echoed hello.")
            else:
                yield TokenFrame(content='```json\n{"tool": "echo", "args": {"text": "hello"}}\n```')

    class Provs:
        def get(self, _):
            return Prov()

        def default(self):
            return Prov()

    app = types.SimpleNamespace(state=types.SimpleNamespace(tools=Reg(), providers=Provs()))

    frames = [f async for f in service.run_agent(app, "tiny-model:1b", "echo hello")]
    kinds = [f.type for f in frames]

    assert "progress" in kinds  # compatibility-mode notice
    assert "tool_call" in kinds
    assert "tool_result" in kinds
    assert kinds[-1] == "done"
    # the tool actually ran and its result was fed back, producing a final answer
    result_frame = next(f for f in frames if f.type == "tool_result")
    assert result_frame.result == {"echoed": "hello"}
    assert any(f.type == "token" and "finished" in f.content.lower() for f in frames)
