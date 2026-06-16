"""Agent approval primitive: a waiting call is released by resolve_approval."""

from __future__ import annotations

import asyncio

from gild.modules.agent.backend import service


async def test_approval_resolves_true():
    task = asyncio.create_task(service._wait_approval("call-x"))
    await asyncio.sleep(0.05)
    assert service.resolve_approval("call-x", True) is True
    assert await task is True


async def test_approval_resolves_false():
    task = asyncio.create_task(service._wait_approval("call-y"))
    await asyncio.sleep(0.05)
    assert service.resolve_approval("call-y", False) is True
    assert await task is False


def test_resolve_unknown_call_is_noop():
    assert service.resolve_approval("does-not-exist", True) is False
