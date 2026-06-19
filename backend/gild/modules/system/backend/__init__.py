"""System module manifest — registers the live hardware/model HUD at /api/m/system."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="system",
    title="System",
    router=router,
    nav=NavItem(title="System", icon="system", route="/system", group="Workspace", order=50),
)
