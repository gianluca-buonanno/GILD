"""Broker-free job registry (stub).

Phase 1 defines the uniform job contract (POST -> job_id -> /jobs/{id}/stream) so every
long operation in later phases (deep research, batch pulls, embeddings) shares one progress
primitive. Fully fleshed out in Phase 5.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum

from ..db.base import new_ulid


class JobStatus(str, Enum):
    pending = "pending"
    running = "running"
    done = "done"
    error = "error"
    interrupted = "interrupted"


@dataclass
class Job:
    id: str
    kind: str
    status: JobStatus = JobStatus.pending
    progress: float = 0.0
    detail: str = ""
    result: dict | None = field(default=None)


class JobRegistry:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}

    def create(self, kind: str) -> Job:
        job = Job(id=new_ulid(), kind=kind)
        self._jobs[job.id] = job
        return job

    def get(self, job_id: str) -> Job | None:
        return self._jobs.get(job_id)

    def all(self) -> list[Job]:
        return list(self._jobs.values())
