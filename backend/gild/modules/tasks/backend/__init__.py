"""Tasks module manifest. Re-registers enabled scheduled tasks on the scheduler at startup."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest, NavItem

from .router import router
from .service import setup_tasks

MANIFEST = ModuleManifest(
    id="tasks",
    title="Tasks",
    router=router,
    nav=NavItem(title="Tasks", icon="tasks", route="/tasks", group="Workspace", order=42),
    setup=setup_tasks,
)
