"""Memory module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router
from .tools import memory_tools

MANIFEST = ModuleManifest(
    id="memory",
    title="Memory",
    router=router,
    nav=NavItem(title="Memory", icon="memory", route="/memory", group="Workspace", order=30),
    tools=memory_tools(),
)
