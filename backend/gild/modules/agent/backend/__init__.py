"""Agent module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="agent",
    title="Agent",
    router=router,
    nav=NavItem(title="Agent", icon="agent", route="/agent", group="Workspace", order=15),
)
