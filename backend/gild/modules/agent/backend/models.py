"""Agent run persistence — runs survive tab switches, reloads, and restarts.

``AgentRun`` is one queued/executed task; ``AgentEvent`` is its replayable event log
(text is coalesced into blocks at step boundaries; tool/approval/error frames stored as-is).
"""

from __future__ import annotations

from sqlmodel import Field

from gild.db.base import IDModel


class AgentRun(IDModel, table=True):
    __tablename__ = "agent_runs"

    title: str = ""
    prompt: str
    model: str | None = None
    options_json: str = "{}"  # serve options (num_ctx/num_gpu), JSON
    # queued | running | done | error | cancelled | interrupted
    status: str = Field(default="queued", index=True)
    error: str | None = None
    answer: str = ""  # the final text answer (for previews + follow-up context)
    continue_from: str | None = None  # prior run id this one follows up on
    # Set when this run was produced by a schedule (scheduled_tasks.id). A recurring task is just
    # a run with a trigger, so its executions are first-class runs with the same event log, replay
    # and resume — not a `last_result` string. Deliberately not a cross-module FK; the run outlives
    # the schedule if the schedule is deleted. Arrives via the additive auto-migration.
    task_id: str = Field(default="", index=True)
    # Approval policy for unattended runs: "" = interactive (a person is watching).
    approval: str = ""  # "" | auto_approve | auto_deny


class AgentEvent(IDModel, table=True):
    __tablename__ = "agent_events"

    run_id: str = Field(index=True, foreign_key="agent_runs.id")
    seq: int = Field(index=True)
    frame: str  # orjson-encoded frame dict
