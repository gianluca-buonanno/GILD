"""Deep Research persistence: a run + its append-only steps (for reconnect/replay)."""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class ResearchRun(IDModel, table=True):
    __tablename__ = "research_runs"

    query: str
    status: str = "running"  # running | done | error | interrupted
    report: str = ""
    sources_json: str = "[]"  # checkpoint of gathered sources (enables resume)


class ResearchStep(IDModel, table=True):
    __tablename__ = "research_steps"

    run_id: str = Field(foreign_key="research_runs.id", index=True)
    kind: str  # plan | search | read | synthesize | note | error
    title: str = ""
    detail: str = ""
