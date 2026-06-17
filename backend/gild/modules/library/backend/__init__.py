"""Library module manifest — chat with your own local files (private RAG)."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="library",
    title="Library",
    router=router,
    nav=NavItem(title="Library", icon="library", route="/library", group="Workspace", order=35),
)
