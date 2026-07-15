"""Agent module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from . import models  # noqa: F401 — register AgentRun/AgentEvent tables on shared metadata
from .queue import setup_agent
from .router import router

MANIFEST = ModuleManifest(
    id="agent",
    title="Agent",
    router=router,
    nav=NavItem(title="Agent", icon="agent", route="/agent", group="Workspace", order=15),
    setup=setup_agent,
)
