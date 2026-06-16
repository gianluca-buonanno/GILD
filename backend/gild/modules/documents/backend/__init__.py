"""Documents module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="documents",
    title="Documents",
    router=router,
    nav=NavItem(title="Documents", icon="documents", route="/documents", group="Workspace", order=22),
)
