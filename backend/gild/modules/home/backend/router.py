"""Home has no endpoints of its own.

The command centre is composed entirely from data other modules already expose (agent runs,
research threads, chats, documents, schedules) plus two kernel endpoints (`/notifications` and
`/last-seen`). Inventing a bespoke `/api/m/home/feed` would have duplicated that logic server-side
and given it a second place to drift from. The router exists so the module can carry a nav entry —
the sidebar is registry-driven, so a page without a manifest cannot appear in it.
"""

from __future__ import annotations

from fastapi import APIRouter

router = APIRouter()
