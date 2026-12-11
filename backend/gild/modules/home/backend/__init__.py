"""Home module manifest — nav entry only (see router.py for why it has no endpoints)."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="home",
    title="Home",
    router=router,
    nav=NavItem(title="Home", icon="home", route="/", group="Workspace", order=5),
)
