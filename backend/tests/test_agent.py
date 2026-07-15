"""Agent approval primitive: a waiting call is released by resolve_approval.

The approval gate lives in engine.py (post-rework). `_wait_approval(call_id, tool_name, owner)`
resolves to a (approved, always) tuple; `resolve_approval` sets it and returns whether it matched.
"""

from __future__ import annotations

import asyncio

from gild.modules.agent.backend import engine


async def test_approval_resolves_true():
    task = asyncio.create_task(engine._wait_approval("call-x", "shell.run", "run-x"))
    await asyncio.sleep(0.05)
    assert engine.resolve_approval("call-x", True) is True
    assert await task == (True, False)


async def test_approval_resolves_false():
    task = asyncio.create_task(engine._wait_approval("call-y", "shell.run", "run-y"))
    await asyncio.sleep(0.05)
    assert engine.resolve_approval("call-y", False) is True
    assert await task == (False, False)


async def test_approval_always_flag():
    task = asyncio.create_task(engine._wait_approval("call-z", "shell.run", "run-z"))
    await asyncio.sleep(0.05)
    assert engine.resolve_approval("call-z", True, always=True) is True
    assert await task == (True, True)


def test_resolve_unknown_call_is_noop():
    assert engine.resolve_approval("does-not-exist", True) is False
