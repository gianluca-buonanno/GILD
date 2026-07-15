"""Deep Research module manifest. Marks orphaned runs interrupted at startup."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router
from .service import mark_orphans

MANIFEST = ModuleManifest(
    id="research",
    title="Deep Research",
    router=router,
    nav=NavItem(
        title="Deep Research",
        icon="research",
        route="/research",
        group="Workspace",
        order=44,
        requires_network=True,  # core pipeline gathers web sources; errors offline ("No sources gathered")
    ),
    setup=mark_orphans,
)
