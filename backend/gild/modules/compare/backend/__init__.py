"""Compare module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="compare",
    title="Compare",
    router=router,
    nav=NavItem(title="Compare", icon="compare", route="/compare", group="Workspace", order=24),
)
