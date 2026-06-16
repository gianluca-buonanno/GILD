"""GILD_HOME resolution — one portable folder holds ALL runtime data.

Default: %LOCALAPPDATA%\\GILD (NOT a OneDrive-synced location). Override with the
GILD_HOME environment variable. Deleting this folder fully resets the app; the repo
never contains runtime data.
"""

from __future__ import annotations

import os
from pathlib import Path


def _resolve_home() -> Path:
    override = os.environ.get("GILD_HOME")
    if override:
        return Path(override).expanduser()
    base = os.environ.get("LOCALAPPDATA") or str(Path.home())
    return Path(base) / "GILD"


GILD_HOME: Path = _resolve_home()

DB_PATH: Path = GILD_HOME / "gild.db"
VECTORS_DIR: Path = GILD_HOME / "vectors"
MODELS_EMBED_DIR: Path = GILD_HOME / "models" / "embed"
BLOBS_DIR: Path = GILD_HOME / "blobs"
DOCUMENTS_DIR: Path = GILD_HOME / "documents"
EXPORTS_DIR: Path = GILD_HOME / "exports"
LOGS_DIR: Path = GILD_HOME / "logs"
WORKSPACE_DIR: Path = GILD_HOME / "workspace"  # the agent's fs/shell sandbox root
SKILLS_DIR: Path = GILD_HOME / "skills"  # markdown + frontmatter procedures

_ALL_DIRS = (
    GILD_HOME,
    VECTORS_DIR,
    MODELS_EMBED_DIR,
    BLOBS_DIR,
    DOCUMENTS_DIR,
    EXPORTS_DIR,
    LOGS_DIR,
    WORKSPACE_DIR,
    SKILLS_DIR,
)


def ensure_dirs() -> None:
    for path in _ALL_DIRS:
        path.mkdir(parents=True, exist_ok=True)


def db_url() -> str:
    """SQLAlchemy async URL. Forward slashes so Windows drive paths parse correctly."""
    return f"sqlite+aiosqlite:///{DB_PATH.as_posix()}"
