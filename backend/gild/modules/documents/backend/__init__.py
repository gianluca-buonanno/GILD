"""Documents module manifest — the unified document workspace.

Author markdown docs AND import files/folders/uploads; everything is embedded into one hybrid
(vector + keyword) index, searchable and answerable with citations. Absorbs the former Library
module's private-RAG capability.
"""

from __future__ import annotations

from typing import Any

from gild.kernel.types import ModuleManifest, NavItem

from . import service
from .router import router
from .tools import knowledge_tools


async def setup(app: Any) -> None:
    # Index any pre-existing authored docs that have no chunks yet (one-time, in the background).
    service._spawn(service.backfill_authored())


MANIFEST = ModuleManifest(
    id="documents",
    title="Documents",
    router=router,
    nav=NavItem(title="Documents", icon="documents", route="/documents", group="Workspace", order=22),
    tools=knowledge_tools(),
    setup=setup,
)
