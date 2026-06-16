"""In-process async pub/sub event bus.

Modules cooperate by publishing/subscribing (e.g. ``email.message.flagged`` -> Notes
creates a task) and degrade gracefully if the other module is absent. No broker.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Awaitable, Callable
from typing import Any

Handler = Callable[[Any], Awaitable[None] | None]


class EventBus:
    def __init__(self) -> None:
        self._subs: dict[str, list[Handler]] = defaultdict(list)

    def subscribe(self, topic: str, handler: Handler) -> None:
        self._subs[topic].append(handler)

    async def publish(self, topic: str, payload: Any = None) -> None:
        for handler in list(self._subs.get(topic, [])):
            result = handler(payload)
            if asyncio.iscoroutine(result):
                await result
