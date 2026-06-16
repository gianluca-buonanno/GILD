# GILD — Phase 5 (Notes, Tasks, Deep Research)

**Delivered:** quick **notes with reminders** that fire through a channel; a **todo list** + **cron/interval
scheduled AI tasks**; and a multi-step **Deep Research** runner (search → read → synthesize a cited report)
with streamed, persisted, reconnectable steps. Built on shared infra added this phase: an in-process
**APScheduler** + a module `setup()` hook + a **notifications** system.

---

## Shared infrastructure

| Piece | Detail |
|---|---|
| Scheduler | `AsyncIOScheduler` started in the app lifespan (`app.state.scheduler`), stopped on shutdown |
| Module setup | `ModuleManifest.setup(app)` — modules register scheduler jobs at startup (Notes reminder check; Tasks re-register; Research orphan recovery) |
| Notifications | `gild/notify.py` — a `Notification` table the UI polls + an optional **ntfy** push (network-gated). Channels: `browser`, `browser,ntfy`. Kernel routes: `GET /api/kernel/notifications`, `POST /notifications/read` |
| Notifications watcher | `components/shell/NotificationsWatcher.tsx` polls every 20s and raises **browser notifications** |

---

## Modules

**Notes** (`gild/modules/notes/`) — CRUD + `remind_at`/`channel`; a 30s scheduler job fires due reminders via `notify.deliver`. UI: list + editor + datetime reminder + channel.

**Tasks** (`gild/modules/tasks/`) — todos (CRUD/toggle) + **scheduled tasks** (interval seconds or 5-field cron) that run a model action and notify the result; enable/disable, run-now, last-result. Tasks re-register on startup. UI: todos + scheduled-task manager.

**Deep Research** (`gild/modules/research/`) — `run_pipeline`: plan queries → `web.search` each → `web.fetch` top sources → synthesize a cited report (streamed). Steps persisted to `research_steps`; the originating tab streams live; a reconnecting tab uses `GET /research/stream/{id}` (DB-poll replay). Orphaned `running` runs → `interrupted` at startup; gathered sources are checkpointed in `sources_json`. UI: runs list + query + live steps + cited report.

---

## Acceptance criteria (roadmap)

- [x] A reminder fires through a chosen channel; a cron job runs an AI action on schedule. *(Verified live: a past-due note reminder fired through the 30s scheduler job and surfaced as a notification. Scheduled tasks run an interval/cron model action and notify; run-now provided.)*
- [x] A research run gathers/reads/synthesizes sources into a **cited report**; closing/reopening reconnects to the live stream; a crash mid-run resumes from the last checkpoint. *(Verified live: planned 2 searches → read 4 real sources → cited report. Reconnect replays persisted steps + final report. Crash → `interrupted` with sources checkpointed.)*

`pytest` **27 passed** total across all phases.

---

## Known gaps / deferred

- ~~**Scheduled tasks** run a plain model completion (no tools)~~ **DONE (Step 2)** — a task's `mode` is `chat` (plain completion) or `agent` (tool-using). Unattended agent runs use a non-interactive approval policy: read-only tools run, but dangerous tools (fs.write, shell, MCP) are **auto-denied** unless the task is explicitly `auto_approve`. See `run_agent(..., approval=...)` and `tasks/service.py` `_run_agent_task`.
- ~~**Research resume** is partial~~ **DONE (Step 2)** — the synthesis report is now checkpointed incrementally, so `reconnect_stream` replays the steps **and streams the report token-by-token** (delta-based) to a reconnecting tab. Interrupted/errored runs show a **Resume** action that skips straight to a fresh streamed synthesis from the checkpointed sources (`resume_run` → `_synthesize`; falls back to re-`_gather` only if no sources were saved). Note: resume re-synthesizes cleanly from the checkpoint rather than continuing a half-written report verbatim (LLM mid-text continuation is unreliable). See `modules/research/backend/service.py`.
- **Notification channels:** browser + ntfy implemented; email deferred. There's no in-app notification center / bell yet (browser toasts only).
