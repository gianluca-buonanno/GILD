"""Skills module manifest. No sidebar panel in Phase 3 (skills are agent-callable tools +
a REST API; a dedicated editor arrives with the Documents editor in Phase 4)."""

from __future__ import annotations

from gild.kernel.types import ModuleManifest

from .router import router
from .tools import skills_tools

MANIFEST = ModuleManifest(
    id="skills",
    title="Skills",
    router=router,
    nav=None,
    tools=skills_tools(),
)
