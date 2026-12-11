"""The /api/kernel/capabilities contract.

The frontend renders affordances from this, so a fully-offline install simply doesn't show
network-dependent UI — offline-as-default expressed in the API, not patched into the UI.
"""

from __future__ import annotations

from typing import Any

from ..net import get_offline


async def build_capabilities(app: Any) -> dict:
    providers = getattr(app.state, "providers", None)
    plist: list[dict] = []
    if providers is not None:
        for provider in providers.all():
            try:
                up = await provider.health()
            except Exception:
                up = False
            plist.append(
                {
                    "id": provider.id,
                    "label": provider.label,
                    "requires_network": provider.requires_network,
                    "up": up,
                }
            )
    ollama_up = any(p["id"] == "ollama" and p["up"] for p in plist)
    return {
        "offline": get_offline(),
        "locked": False,  # network lock removed; reported for one release so old bundles don't break
        "ollama": ollama_up,
        "providers": plist,
    }
