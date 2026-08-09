"""Screen Sage module manifest — a privacy-fenced local vision copilot.

Reads a single cropped screenshot with a LOCAL vision model (via loopback Ollama). Nothing
leaves the machine: requires_network=False and the provider is loopback-only by construction.
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router

MANIFEST = ModuleManifest(
    id="vision",
    title="Screen Sage",
    router=router,
    # Folded into the Chat tab (Screen mode); router still serves /api/m/vision/*.
    nav=None,
)
