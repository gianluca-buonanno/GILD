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
    # One-time: fold any legacy Notes rows into the unified store BEFORE backfill indexes them.
    await service.migrate_notes()
    # Index any pre-existing / just-migrated authored docs that have no chunks yet (background).
    service._spawn(service.backfill_authored())
    # Reminders (inherited from Notes): fire due reminders on any authored doc.
    app.state.scheduler.add_job(
        service.check_reminders,
        "interval",
        seconds=30,
        args=[app],
        id="documents.reminders",
        replace_existing=True,
    )


MANIFEST = ModuleManifest(
    id="documents",
    title="Workspace",
    router=router,
    nav=NavItem(title="Workspace", icon="documents", route="/documents", group="Workspace", order=22),
    tools=knowledge_tools(),
    setup=setup,
)
