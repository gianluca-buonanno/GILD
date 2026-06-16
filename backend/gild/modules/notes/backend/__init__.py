"""Notes module manifest. Registers a periodic reminder check on the scheduler."""

from __future__ import annotations

from typing import Any

from gild.kernel.types import ModuleManifest, NavItem

from . import service
from .router import router


async def _setup(app: Any) -> None:
    app.state.scheduler.add_job(
        service.check_reminders,
        "interval",
        seconds=30,
        args=[app],
        id="notes.reminders",
        replace_existing=True,
    )


MANIFEST = ModuleManifest(
    id="notes",
    title="Notes",
    router=router,
    nav=NavItem(title="Notes", icon="notes", route="/notes", group="Workspace", order=40),
    setup=_setup,
)
