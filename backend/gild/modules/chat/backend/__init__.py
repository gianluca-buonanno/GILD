"""Chat module manifest."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from . import models  # noqa: F401 — register Persona/ChatSession tables on shared metadata
from .personas import seed_personas
from .router import router

MANIFEST = ModuleManifest(
    id="chat",
    title="Chat",
    router=router,
    nav=NavItem(title="Chat", icon="chat", route="/", group="Workspace", order=10),
    setup=seed_personas,
)
