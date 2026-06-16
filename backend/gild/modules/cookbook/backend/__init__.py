"""Cookbook module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="cookbook",
    title="Cookbook",
    router=router,
    nav=NavItem(title="Cookbook", icon="cookbook", route="/cookbook", group="Workspace", order=20),
)
