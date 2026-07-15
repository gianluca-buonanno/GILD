"""Compatibility surface over the agent engine.

The engine itself lives in ``engine.py`` and the queue in ``queue.py``. This module keeps the
stable entry points other code relies on:

- ``run_agent(app, model, content, approval=...)`` — inline execution used by scheduled
  agent tasks (tasks module). Same signature and frame stream as v1.
- ``resolve_approval(call_id, approved, always=False)`` — resolves the approve-each gate.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from gild.kernel.activity import activity
from gild.streaming.schema import Frame

from .engine import EngineParams, resolve_approval, run_engine  # noqa: F401 (re-export)


async def run_agent(
    app: Any, model: str | None, content: str, approval: str = "interactive"
) -> AsyncIterator[Frame]:
    """approval: 'interactive' (UI approve-each) | 'auto_deny' | 'auto_approve' (unattended)."""
    act = activity.start("agent", content, model)
    params = EngineParams(
        app=app, model=model or "", content=content, approval=approval, act=act, owner=act.id
    )
    try:
        async for f in run_engine(params):
            if act.cancelled.is_set():
                break
            yield f
    finally:
        activity.finish(act.id)
