"""Tasks persistence: simple todos + scheduled AI tasks."""

from __future__ import annotations

from gild.db.base import IDModel


class Todo(IDModel, table=True):
    __tablename__ = "todos"

    text: str
    done: bool = False


class ScheduledTask(IDModel, table=True):
    __tablename__ = "scheduled_tasks"

    title: str
    prompt: str  # the action the model runs on schedule
    trigger_kind: str = "interval"  # interval | cron
    trigger_value: str = "3600"  # seconds (interval) or a 5-field crontab (cron)
    channel: str = "browser"
    enabled: bool = True
    last_run: str | None = None
    last_result: str = ""
