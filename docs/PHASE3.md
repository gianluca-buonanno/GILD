# GILD — Phase 3 (Memory + Agent)

**Delivered:** persistent hybrid memory (LanceDB vectors + SQLite FTS5, fused with RRF) with distillation
and JSON import/export; a bounded **ReAct agent** with native tool-calling and streamed steps; a sandboxed
**tool layer** (memory / files / web / shell); an **MCP client adapter**; and **skills**. Plus the
user-requested **privacy network toggle** (Local-only ↔ Network, hold-to-lock, server-enforced).

---

## Scope decisions

| Area | Decision |
|---|---|
| Embeddings | `fastembed` (ONNX **CPU**) `bge-small-en-v1.5` (384-dim) — keeps all VRAM for the LLM |
| Vector store | **LanceDB** (embedded) behind `gild/vector/store.py`; SQLite remains source of truth |
| Keyword | SQLite **FTS5** (manual-synced, stopword-filtered) |
| Fusion | **Reciprocal Rank Fusion** (`gild/vector/recall.py`, pure + unit-tested) |
| Agent | bounded **ReAct loop** (`MAX_STEPS=6`), **native + prompted (Tier B/C) tool-calling**; tool errors returned as data so the model self-corrects |
| Tool registry | typed (`gild/tools/`), feature modules contribute tools via `manifest.tools` |
| Shell safety | allowlist + `create_subprocess_exec` (no shell) + workspace cwd jail + scrubbed env + timeout + **Win32 Job Object (KILL_ON_JOB_CLOSE)** kill-tree (taskkill `/T` fallback) |
| FS safety | workspace jail via `resolve()` + `is_relative_to` (junction/`..`/abs/UNC all rejected) |
| Approval | dangerous tools (`fs.write`, `shell.run`, all MCP tools) pause the run via an `approval_request` frame; the run blocks on a future released by `POST /approve` |
| MCP | stdio client; each server's tools registered as `mcp.<server>.<tool>`, all gated |
| Skills | markdown + frontmatter files under `GILD_HOME/skills`; agent-callable via `skills.list`/`skills.get` |
| Network privacy | server-authoritative offline kill-switch + hold-to-lock, persisted in SQLite settings |

---

## What was built (key files)

**Vector** — `gild/vector/`: `embed.py` (fastembed), `store.py` (LanceStore), `recall.py` (RRF).
**Memory** — `gild/modules/memory/backend/`: `models.py`, `fts.py`, `service.py` (write/recall/distill/export/import), `router.py`, `tools.py`; `frontend/components/memory/MemoryPanel.tsx`.
**Tools** — `gild/tools/`: `base.py` (Tool/registry), `fs.py`, `web.py`, `shell.py`, `builtin.py`.
**Agent** — `gild/modules/agent/backend/`: `service.py` (ReAct loop + approval registry), `router.py`; `frontend/components/agent/AgentPanel.tsx`, `lib/streaming/useAgentStream.ts`.
**MCP** — `gild/mcp/client.py` (load config, connect stdio servers, register namespaced tools); `config/mcp.json`.
**Skills** — `gild/modules/skills/backend/`: `service.py`, `tools.py`, `router.py`.
**Streaming** — `gild/streaming/schema.py`: added `ProgressFrame` + `ApprovalRequestFrame` to the typed union (mirrored in `frontend/lib/streaming/frames.ts`).
**Network** — `gild/net.py` (`guard_host` + lock), `gild/db/settings.py`, `gild/kernel/routes.py` (`/network`, `/network/lock`), `frontend/components/shell/NetworkToggle.tsx`.

---

## How it works

- **Memory recall** = embed query → LanceDB top-2k + FTS5 top-2k → RRF fuse → fetch rows from SQLite.
- **Agent loop** = stream a tool-calling model turn; if it calls tools, dispatch them (pausing for approval on dangerous ones), append results, loop; else the streamed content is the final answer.
- **Approval** = `approval_request` frame → UI shows Approve/Deny → `POST /api/m/agent/approve` releases the awaiting future → tool runs or returns "denied by user".
- **MCP** = each configured stdio server is initialized at boot; its tools become `mcp.<server>.<tool>` (gated).

---

## API (selected)

`/api/m/agent/stream` (SSE) · `/api/m/agent/approve` · `/api/m/memory/{write,recall,list,delete,export,import,distill,stats}` · `/api/m/skills/{list,get,create,delete}` · `/api/kernel/tools` · `/api/kernel/network` + `/network/lock`.

---

## Acceptance criteria (roadmap)

- [x] Agent searches the web, reads/writes workspace-jailed files, runs an allowlisted shell command (kill-tree), and remembers across sessions. *(web/fs/shell/memory tools built + registered; agent verified tool-calling live; web gated by the network switch; fs.write/shell gated by approval.)*
- [x] Hybrid recall returns fused vector+keyword hits; memory exports/imports as portable JSON.
- [x] An external MCP server's tools appear namespaced in the unified tool list and respect the permission gate. *(verified live against a local echo MCP server → `mcp.echo.echo`, `requires_approval=True`.)*
- [x] Dangerous tools always gated regardless of model intent. *(`fs.write`, `shell.run`, and every MCP tool carry `requires_approval`; the agent enforces it before dispatch.)*

`pytest` **22 passed**: fs-jail escape, shell allowlist+exec, RRF, network kill-switch + lock, agent approval primitive, skills CRUD, chat SSE, sizing/fit calibration.

---

## Finalize pass (done after the initial Phase 3 build)

- **Shell kill-tree hardened** to a Win32 **Job Object** (`KILL_ON_JOB_CLOSE`) with `taskkill /T` fallback — verified by a 2s-timeout kill test.
- **Tool-arg errors enriched** — on a validation failure the agent gets the expected parameter schema + what it sent, so small models self-correct on the next turn.
- **Chat → "Save to memory"** button distills the current chat session into long-term memory (verified: chat → distill → recall).
- **Polish:** ModelPicker always renders an option for the current model (no first-load flash); empty assistant bubbles are dropped if a turn produces no output.

## Known gaps / deferred (intentional)

- **3-tier tool-calling — DONE (Step 2).** Tier A native (Ollama `tools`); **Tier B/C prompted** path for models *without* native tool support — an injected tool manual + JSON-first protocol parsed by a tolerant parser (fenced/bare JSON **or** ReAct `Action:`), streamed over the same SSE frames with the same approve-each gate. Tier auto-detected via `OllamaProvider.supports_tools` (`/api/show` capabilities, family-heuristic fallback, cached); the UI shows a "compatibility mode" notice. See `modules/agent/backend/service.py` (`_run_native` / `_run_prompted` / `_parse_tool_call`).
- **Agent sessions** are single-shot (no multi-turn agent conversation persistence yet).
- **Auto-distillation** is user-triggered (the "Save to memory" button / `/distill`); auto-on-session-end is still future.
- **Skills** have no dedicated UI (REST + agent tools only); the editor arrives with Documents in Phase 4.
- **MCP** is stdio-only (SSE transport later).
