"""Web tools (network-flagged). Use the shared guarded http client, so the offline
kill-switch ("Local only" mode) blocks them automatically.
"""

from __future__ import annotations

import html as _html
import re

from pydantic import BaseModel, Field

from ..net import OfflineBlockedError
from .base import Tool, ToolContext, ToolResult

_TAG = re.compile(r"<[^>]+>")
_SCRIPT = re.compile(r"<(script|style)\b.*?</\1>", re.S | re.I)
_RESULT = re.compile(r'<a[^>]+class="result__a"[^>]+href="(.*?)".*?>(.*?)</a>', re.S)


def _strip_html(s: str) -> str:
    s = _SCRIPT.sub(" ", s)
    s = _TAG.sub(" ", s)
    return re.sub(r"\s+", " ", _html.unescape(s)).strip()


class SearchArgs(BaseModel):
    query: str
    max_results: int = Field(default=5, ge=1, le=10)


class FetchArgs(BaseModel):
    url: str


def _client(ctx: ToolContext):
    return getattr(ctx.app.state, "http", None) if ctx.app else None


async def _search(args: SearchArgs, ctx: ToolContext) -> ToolResult:
    client = _client(ctx)
    if client is None:
        return ToolResult(ok=False, error="no http client available")
    try:
        r = await client.post(
            "https://html.duckduckgo.com/html/",
            data={"q": args.query},
            headers={"User-Agent": "Mozilla/5.0"},
        )
    except OfflineBlockedError as e:
        return ToolResult(ok=False, error=str(e))
    except Exception as e:
        return ToolResult(ok=False, error=f"search failed: {e}")
    results = []
    for m in _RESULT.finditer(r.text):
        results.append({"title": _strip_html(m.group(2)), "url": m.group(1)})
        if len(results) >= args.max_results:
            break
    return ToolResult(output=results)


async def _fetch(args: FetchArgs, ctx: ToolContext) -> ToolResult:
    client = _client(ctx)
    if client is None:
        return ToolResult(ok=False, error="no http client available")
    try:
        r = await client.get(args.url, headers={"User-Agent": "Mozilla/5.0"}, follow_redirects=True)
    except OfflineBlockedError as e:
        return ToolResult(ok=False, error=str(e))
    except Exception as e:
        return ToolResult(ok=False, error=f"fetch failed: {e}")
    return ToolResult(output={"url": args.url, "status": r.status_code, "text": _strip_html(r.text)[:8000]})


def web_tools() -> list[Tool]:
    return [
        Tool(
            "web.search",
            "Search the web (DuckDuckGo). Requires network — blocked in Local-only mode.",
            SearchArgs, _search, reads_only=True, requires_network=True,
        ),
        Tool(
            "web.fetch",
            "Fetch a URL and return readable text. Requires network — blocked in Local-only mode.",
            FetchArgs, _fetch, reads_only=True, requires_network=True,
        ),
    ]
