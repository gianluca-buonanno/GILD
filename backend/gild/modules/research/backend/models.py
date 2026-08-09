"""Deep Research persistence: a run + its append-only steps (for reconnect/replay)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class ResearchRun(IDModel, table=True):
    """One turn of research. Turns sharing a ``session_id`` form a threaded conversation.

    ``session_id`` / ``turn`` arrive via the additive auto-migration, so pre-existing rows carry
    ``session_id == ""`` — readers treat those as a one-turn session keyed by the run's own id.
    """

    __tablename__ = "research_runs"

    query: str
    status: str = "running"  # running | done | error | interrupted
    report: str = ""
    sources_json: str = "[]"  # checkpoint of gathered sources (enables resume)
    session_id: str = Field(default="", index=True)
    turn: int = 0  # 0-based position within the session


class ResearchStep(IDModel, table=True):
    __tablename__ = "research_steps"

    run_id: str = Field(foreign_key="research_runs.id", index=True)
    kind: str  # plan | search | read | synthesize | note | error
    title: str = ""
    detail: str = ""
