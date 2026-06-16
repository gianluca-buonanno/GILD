"""Schema bootstrap.

Phase 1 uses ``SQLModel.metadata.create_all`` (idempotent) so users never run a CLI.
Alembic is introduced when the first cross-phase schema change lands; at that point this
becomes ``alembic upgrade head`` at boot. Module table classes must be imported (via the
module loader) BEFORE this runs so they are registered on the shared metadata.
"""

from __future__ import annotations

from sqlmodel import SQLModel

from ..log import get_logger
from ..notify import Notification  # noqa: F401 — register the notifications table
from .engine import engine
from .settings import Setting  # noqa: F401 — register the settings table on the metadata

log = get_logger("gild.db")


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(SQLModel.metadata.create_all)
    log.info("Database ready (create_all). Tables: %s", sorted(SQLModel.metadata.tables))
