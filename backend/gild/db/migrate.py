"""Schema bootstrap.

GILD uses ``SQLModel.metadata.create_all`` (idempotent) so users never run a CLI — plus a small
**additive** auto-migration that ``ADD COLUMN``s any model field missing from a live table. That
covers the common "new optional field" change without Alembic; it never drops or alters columns
(a destructive change is still the trigger to adopt Alembic). Module table classes must be
imported (via the module loader) BEFORE this runs so they're registered on the shared metadata.
"""

from __future__ import annotations

import sqlalchemy as sa
from sqlmodel import SQLModel

from ..log import get_logger
from ..notify import Notification  # noqa: F401 — register the notifications table
from .engine import engine
from .settings import Setting  # noqa: F401 — register the settings table on the metadata

log = get_logger("gild.db")


def _sql_default(coltype: sa.types.TypeEngine) -> str | None:
    """A safe literal default so an added NOT-NULL-ish column populates existing rows."""
    if isinstance(coltype, (sa.Integer, sa.Boolean)):
        return "0"
    if isinstance(coltype, (sa.String, sa.Text)):
        return "''"
    return None


def _add_missing_columns(conn: sa.Connection) -> None:
    insp = sa.inspect(conn)
    for table_name, table in SQLModel.metadata.tables.items():
        if not insp.has_table(table_name):
            continue
        existing = {c["name"] for c in insp.get_columns(table_name)}
        for col in table.columns:
            if col.name in existing:
                continue
            coltype = col.type.compile(dialect=conn.dialect)
            ddl = f'ALTER TABLE "{table_name}" ADD COLUMN "{col.name}" {coltype}'
            default = _sql_default(col.type)
            if default is not None:
                ddl += f" DEFAULT {default}"
            conn.exec_driver_sql(ddl)
            log.info("schema: added column %s.%s", table_name, col.name)


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(SQLModel.metadata.create_all)
        await conn.run_sync(_add_missing_columns)
    log.info("Database ready (create_all + column sync). Tables: %s", sorted(SQLModel.metadata.tables))
