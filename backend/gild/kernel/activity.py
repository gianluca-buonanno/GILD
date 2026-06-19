"""In-memory registry of running operations (chat/agent streams) for the System cockpit.

Each long-running stream registers an Activity, bumps a token counter as it streams, and checks
its cancel Event so the System panel can stop it server-side. Purely in-memory; cleared on restart.
"""

from __future__ import annotations

import asyncio
import itertools
import time
from dataclasses import dataclass, field

_ids = itertools.count(1)


@dataclass
class Activity:
    kind: str  # "chat" | "agent"
    label: str
    model: str | None = None
    id: str = field(default_factory=lambda: f"act-{next(_ids)}")
    started: float = field(default_factory=time.monotonic)
    tokens: int = 0
    first_token_at: float | None = None
    cancelled: asyncio.Event = field(default_factory=asyncio.Event)

    def on_token(self, n: int = 1) -> None:
        if self.first_token_at is None:
            self.first_token_at = time.monotonic()
        self.tokens += n

    def snapshot(self) -> dict:
        now = time.monotonic()
        gen = (now - self.first_token_at) if self.first_token_at else 0.0
        return {
            "id": self.id,
            "kind": self.kind,
            "label": self.label,
            "model": self.model,
            "elapsed_s": round(now - self.started, 1),
            "tokens": self.tokens,
            "tok_s": round(self.tokens / gen, 1) if gen > 0.3 else 0.0,
            "ttft_s": round(self.first_token_at - self.started, 2) if self.first_token_at else None,
            "cancelling": self.cancelled.is_set(),
        }


class ActivityRegistry:
    def __init__(self) -> None:
        self._items: dict[str, Activity] = {}

    def start(self, kind: str, label: str, model: str | None = None) -> Activity:
        act = Activity(kind=kind, label=(label or "").strip()[:80] or kind, model=model)
        self._items[act.id] = act
        return act

    def finish(self, act_id: str) -> None:
        self._items.pop(act_id, None)

    def cancel(self, act_id: str) -> bool:
        a = self._items.get(act_id)
        if a is None:
            return False
        a.cancelled.set()
        return True

    def snapshot(self) -> list[dict]:
        return [a.snapshot() for a in list(self._items.values())]


activity = ActivityRegistry()
