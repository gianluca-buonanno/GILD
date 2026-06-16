"""Chat module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="chat",
    title="Chat",
    router=router,
    nav=NavItem(title="Chat", icon="chat", route="/", group="Workspace", order=10),
)
