"""Screen Sage module manifest — a privacy-fenced local vision copilot.

Reads a single cropped screenshot with a LOCAL vision model (via loopback Ollama). Nothing
leaves the machine: requires_network=False and the provider is loopback-only by construction.
"""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router

MANIFEST = ModuleManifest(
    id="vision",
    title="Screen Sage",
    router=router,
    nav=NavItem(
        title="Screen Sage",
        icon="eye",
        route="/vision",
        group="Workspace",
        order=40,
        requires_network=False,
    ),
)
