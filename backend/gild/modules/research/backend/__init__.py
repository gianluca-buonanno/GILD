"""Deep Research module manifest. Marks orphaned runs interrupted at startup.

Folded into the Chat tab (Research mode) — no sidebar entry — but the router stays mounted so
/api/m/research/* still powers it.
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router
from .service import mark_orphans

MANIFEST = ModuleManifest(
    id="research",
    title="Deep Research",
    router=router,
    nav=None,  # folded into the Chat tab (Research mode); router still serves /api/m/research/*
    setup=mark_orphans,
)
