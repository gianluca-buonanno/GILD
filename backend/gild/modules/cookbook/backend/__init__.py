"""Cookbook module manifest.

The router stays mounted (the catalog/fit/pull API powers the System hub's Catalog tab), but the
module no longer shows its own sidebar entry — it has been folded into the System cockpit.
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router

MANIFEST = ModuleManifest(
    id="cookbook",
    title="Cookbook",
    router=router,
    nav=None,  # folded into the System hub (Catalog tab); router still serves /api/m/cookbook/*
)
