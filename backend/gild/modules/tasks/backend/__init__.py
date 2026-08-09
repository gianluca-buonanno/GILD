"""Tasks module manifest. Re-registers enabled scheduled tasks on the scheduler at startup."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router
from .service import setup_tasks

MANIFEST = ModuleManifest(
    id="tasks",
    title="Tasks",
    router=router,
    # Folded into the Agent tab: a scheduled task is an agent run with a trigger, and todos are a
    # section there. Router still serves /api/m/tasks/*.
    nav=None,
    setup=setup_tasks,
)
