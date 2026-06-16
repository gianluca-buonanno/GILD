"""Module loader: importlib scan of gild.modules.*.backend, topo-sorted by ``requires``.

Nothing in core ever imports a module; the loader is the one place that knows they exist.
Importing a module's backend package registers its SQLModel tables on the shared metadata.
"""

from __future__ import annotations

import importlib
import pkgutil

from ..log import get_logger
from .types import ModuleManifest

log = get_logger("gild.loader")


def discover() -> list[ModuleManifest]:
    from .. import modules as modules_pkg

    found: list[ModuleManifest] = []
    for info in pkgutil.iter_modules(modules_pkg.__path__):
        try:
            mod = importlib.import_module(f"gild.modules.{info.name}.backend")
        except Exception as exc:  # a broken module must not take down the app
            log.warning("Module '%s' failed to load: %s", info.name, exc)
            continue
        manifest = getattr(mod, "MANIFEST", None)
        if isinstance(manifest, ModuleManifest):
            found.append(manifest)
        else:
            log.warning("Module '%s' has no MANIFEST; skipped", info.name)
    return _toposort(found)


def _toposort(mods: list[ModuleManifest]) -> list[ModuleManifest]:
    by_id = {m.id: m for m in mods}
    out: list[ModuleManifest] = []
    seen: set[str] = set()

    def visit(m: ModuleManifest) -> None:
        if m.id in seen:
            return
        for dep in m.requires:
            if dep in by_id:
                visit(by_id[dep])
        seen.add(m.id)
        out.append(m)

    for m in mods:
        visit(m)
    return out
