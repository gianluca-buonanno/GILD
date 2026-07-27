"""Compare module manifest.

Folded into the Chat tab (Compare mode) — no sidebar entry — but the router stays mounted so
/api/m/compare/* still powers it.
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router

MANIFEST = ModuleManifest(
    id="compare",
    title="Compare",
    router=router,
    nav=None,  # folded into the Chat tab (Compare mode); router still serves /api/m/compare/*
)
