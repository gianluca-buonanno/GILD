"""SSE framing helpers."""

from __future__ import annotations

import orjson
from pydantic import BaseModel

# Headers that keep proxies/servers from buffering or transforming the stream.
SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}

HEARTBEAT = b": keep-alive\n\n"


def encode(frame: BaseModel) -> bytes:
    """One SSE message: ``data: {json}\\n\\n``."""
    return b"data: " + orjson.dumps(frame.model_dump(mode="json")) + b"\n\n"
