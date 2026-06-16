# GILD — ARCHITECTURE.md

**Generative Intelligence, Locally Deployed.** A self-hosted, local-first, privacy-first AI workspace for a single developer on an RTX 4080 SUPER / Ryzen 9 7950X / 128 GB / Windows 11 machine. This document is the authoritative, decisive architecture. There are no options below — only decisions.

---

## 0. One-paragraph spine

GILD runs as **two processes in dev** (Next.js dev server on :3000 + a single FastAPI/Uvicorn process on :8000) that **collapse to ONE user-facing process in run mode** (FastAPI serves the pre-built Next.js static export). **Ollama** is the only other local service (it installs as a Windows background service on :11434). Streaming is **SSE-framed chunked HTTP** consumed by the browser via `fetch()` + `ReadableStream` (not `EventSource`, because we POST; not WebSockets, because token flow is one-directional). State lives in **SQLite (WAL, via SQLModel)** for everything relational, **LanceDB (embedded)** for vectors, **SQLite FTS5** for keyword search, and the **filesystem** for blobs — all under one portable `GILD_HOME` folder, all in-process, **zero database servers**. Background/scheduled work uses **APScheduler in-process** (no Celery, no Redis, no broker). The aesthetic is **Tailwind CSS v4 (`@theme inline`) + CSS custom-property design tokens + Motion v12**, with a **bright aqua Frutiger Aero default theme** and a dark liquid-glass theme generated from the same token set. Everything that talks to a model goes through one **`ModelProvider` protocol** (Ollama first; OpenAI-compatible covers llama.cpp/vLLM/OpenRouter/OpenAI/Copilot). Every feature is a self-registering **module** (router + models + service + jobs + tools), the **sidebar renders from the module registry**, and modules cooperate through a lightweight **in-process event bus** and shared registries — never by importing each other. No message broker, no container requirement, no microservices, no framework lock-in.

This is the **Ship-Fast Pragmatist** spine (unanimous winner of all three judges) hardened with the best ideas the judges flagged from the other three proposals.

---

## 1. System topology

### 1.1 Processes

| Concern | Dev mode | Run mode (daily use) |
|---|---|---|
| Frontend | `next dev` on :3000 (HMR) | Pre-built static export served by FastAPI |
| Backend/API | `uvicorn --reload` on :8000 | `uvicorn` (no reload) on :8000, serves API **and** built UI |
| Model server | Ollama service on :11434 | same |
| Vector DB | **LanceDB embedded** in the FastAPI process | same |
| Keyword search | **SQLite FTS5** (in the same gild.db) | same |
| Relational DB | SQLite file `gild.db` (in-process, WAL) | same |
| Scheduler | APScheduler thread inside FastAPI | same |

**Key simplification:** LanceDB, FTS5, and SQLite run *in-process* with FastAPI. There is no database server, no Redis, no Memurai to start, secure, or supervise. The only external process is Ollama, which Windows already manages as a service. In run mode the user launches **one thing** and opens `http://127.0.0.1:8000`.

```
            ┌─────────────────────────────────────────────────────┐
  Browser ──┤  http://127.0.0.1:8000                              │
  / PWA     │                                                     │
            │   FastAPI (Uvicorn, single async process)           │
            │   ├─ /api/m/<module>/*   self-registered routers    │
            │   ├─ /api/kernel/*       modules registry, caps, etc │
            │   ├─ /  (run mode) static Next.js export             │
            │   ├─ LanceDB (embedded, ./vectors)                  │
            │   ├─ SQLite + FTS5 via SQLModel (gild.db)           │
            │   ├─ APScheduler (cron/reminders/research steps)     │
            │   ├─ Event bus (in-process asyncio pub/sub)          │
            │   └─ HTTPX (offline kill-switch enforced here)       │
            └──────────────┬──────────────────────────────────────┘
                           │ HTTP (127.0.0.1)
                           ▼
                 Ollama service :11434  ──►  GGUF models on disk
                 (later: llama.cpp :8080, vLLM via WSL, remote APIs)
```

### 1.2 Why this topology (decisions, not options)

- **One backend process** = one place for logs, one lifecycle, one config. On Windows, fewer processes = fewer "which terminal died?" failure modes.
- **Embedding the DBs** removes the single biggest local-app friction ("start Postgres / Redis / Chroma server first"). A privacy-first local app must be *one-command-and-go*.
- **No broker (graft-rejected from Proposals 2 & 4):** for a single human, an async event loop plus offloaded model servers already saturate the GPU. Redis + ARQ + a worker pool is machinery a single user seldom triggers simultaneously, and it tanks Phase-1 velocity and Windows robustness. We keep the **job/queue interface abstracted** so a power user could later swap in ARQ+Memurai via config flag, but the default is in-process `asyncio` + APScheduler.
- **Next.js is a view layer, not the backend.** All server logic (model serving, agent, vectors, scheduler, the SSE concern itself) lives in FastAPI. Putting business logic in Next Route Handlers would split the app's brain across two runtimes.

---

## 2. Frontend stack & the Frutiger Aero / liquid-glass system

### 2.1 Stack (mainstream, pinned)

- **Next.js 15 (App Router) + React 19**, TypeScript strict. Rendered as a mostly-client SPA with **`output: 'export'`** so FastAPI serves it with zero Node runtime in production. (Single-user local app — SSR/RSC buys nothing; the static-export constraint of "no Route Handlers" is a *feature* because all logic is in FastAPI.)
- **Tailwind CSS v4** (`@import "tailwindcss"`, `@theme inline`, `@utility`) — CSS-first config, no `tailwind.config.js`. `@theme inline` is mandatory so utilities resolve the *current* theme's variable at runtime, not the aqua value baked in at build.
- **Motion v12** (package `motion`, import from `motion/react` — NOT the legacy `framer-motion` package) for spring physics, `layout`/shared-element animation, gestures, `AnimatePresence`.
- **next-themes** for `data-theme` persistence with a blocking no-FOUC script.
- **TanStack Query v5** (server state) + **Zustand** (tiny global UI state: active theme, sidebar, current session). No Redux.
- **@tanstack/react-virtual** for chat/list virtualization.
- **CodeMirror 6** for the Documents editor (lighter/more embeddable than Monaco, great mobile behavior). **react-markdown + Shiki** for chat/markdown rendering.
- **Serwist** (`@serwist/next`) for the installable PWA + offline shell — landed in Phase 1 so "installable + works on a plane" is the product identity from day one.
- Helpers: `clsx` + `tailwind-merge` (`cn()`), `@use-gesture/react` (mobile swipe).

### 2.2 The aesthetic is a token system, not per-component styling

Three token tiers, defined once in CSS, consumed via Tailwind v4 `@theme inline`. **Components touch only semantic tokens** (`--glass-fill`, `--accent`, `--text-primary`), whose *values* flip per `data-theme`. This is what makes "one token system, two themes (and future community themes via the theme editor)" real.

```css
:root[data-theme="aqua"] {                 /* DEFAULT — bright 2000s aqua */
  --bg-base: radial-gradient(120% 90% at 15% 0%, #fff 0%, #d6f4ff 35%, transparent 60%),
             radial-gradient(120% 120% at 100% 100%, #c6f56a 0%, transparent 45%),
             linear-gradient(160deg,#8fecff 0%,#1ec8f5 55%,#0487bd 100%);
  --glass-fill: rgba(255,255,255,0.42);
  --glass-fill-strong: rgba(255,255,255,0.62);
  --glass-stroke: rgba(255,255,255,0.85);
  --glass-blur: 18px;
  --gloss-top: rgba(255,255,255,0.75);
  --accent: #06a7df; --accent-soft: rgba(6,167,223,0.16);
  --text-primary: #053247; --text-secondary: #2f6079;
  --shadow-soft: 0 8px 24px -8px rgba(4,103,160,.45);
}
:root[data-theme="dark"] {                 /* secondary toggle, SAME names */
  --glass-fill: rgba(255,255,255,0.06);
  --glass-stroke: rgba(255,255,255,0.22);
  --glass-blur: 22px;
  --gloss-top: rgba(255,255,255,0.18);
  /* aqua accent retained, just brighter for contrast */
}
```

The look is built from a small set of **reusable primitives** (one `.glass` `@utility` per recipe), never copy-pasted: a translucent fill + `backdrop-filter: blur() saturate(180%)` + a 1px bright rim + an inner-light `box-shadow` + a `::before` top-half gloss sheen + an `feTurbulence` data-URI noise overlay to kill gradient banding. A `<GlassPanel>`/`<GlassSurface>` component encapsulates the recipe and centrally enforces the blur budget.

### 2.3 Gorgeous AND snappy — enforced, not hoped (grafted from Proposal 4)

1. **Animate only `transform`/`opacity`/`filter`** (compositor-only); never animate `width`/`top`/`blur()` in hot paths.
2. **`backdrop-filter` is THE budget.** Hard cap of ~3-4 simultaneously-blurred surfaces (sidebar + topbar + 1 active modal). Scroll-list items (chat bubbles, model tiles) use a semi-opaque `--glass-fill` color, **not** real blur. `contain: layout paint style` + `isolation: isolate` on glass cards confines repaints.
3. **rAF token coalescing (grafted from Proposal 4 — the key 60fps trick):** the streaming hook buffers incoming tokens and flushes once per `requestAnimationFrame` into a **dedicated memoized streaming-message leaf component**, so a 4000-token answer never re-renders the rest of the chat list.
4. **Motion springs** `stiffness:520, damping:32, mass:0.7` (SNAPPY, ~180-220ms settle, tiny overshoot) for UI; `stiffness:280, damping:30` (SMOOTH, no overshoot) for large panels. One shared `lib/motion.ts`.
5. **`prefers-reduced-motion`** honored globally; a `data-perf="lite"` mode (auto-engaged on low memory/cores, e.g. phones) swaps `backdrop-filter` for a static frosted fill. On the 4080 SUPER this always runs "full."
6. **`100dvh`**, `(hover: hover)`-gated sheen, ≥44px touch targets, safe-area insets for the PWA.

### 2.4 Theme + modular sidebar

Theme toggle flips `data-theme` on `<html>`; CSS variables cascade instantly (`disableTransitionOnChange` to avoid a laggy wipe). The future theme editor just writes these CSS variables. **The sidebar renders from the module registry** (`GET /api/kernel/modules`), grouped by `sidebar.group` — so installing a module makes its glossy aqua nav bubble appear automatically (grafted from Proposal 2). Per-module `Panel.tsx` views are `next/dynamic` lazy imports so the initial bundle is just shell + sidebar.

---

## 3. Backend stack & API design

### 3.1 Stack (pinned)

- **FastAPI 0.115.x** on **Uvicorn 0.34.x** (`[standard]` extra → httptools, watchfiles, websockets). Async-first.
- **Pydantic v2** for all schemas; OpenAPI → typed TS client via `openapi-typescript` (front/back never drift).
- **SQLModel 0.0.22** (Pydantic + SQLAlchemy 2.0) over **SQLite** with **aiosqlite**. Models double as API schemas and ORM rows.
- **Alembic 1.14** (migrations; `render_as_batch=True` for SQLite ALTERs; FTS5 virtual tables / triggers hand-written in migrations; `upgrade_to_head()` runs at boot so users never touch a CLI).
- **LanceDB** (embedded vector store) + **fastembed** (ONNX CPU embeddings) — see §6.
- **httpx (async)** as the *only* outbound client, with an **offline kill-switch** at the client layer (grafted from Proposal 3): a global flag that refuses any non-loopback host, making the privacy guarantee a mechanism, not a promise.
- **APScheduler 3.x** (SQLAlchemy jobstore in the same gild.db) for cron/reminders/research steps.
- **uv** for env & deps (provisions a standalone CPython, sidestepping the Store-Python landmine).

### 3.2 Concurrency, workers, jobs — without a broker

The API event loop is sacred: validate, route, stream; never block.
- **Streaming + I/O-bound** (chat, model calls, web fetch, IMAP): native `async def` + `httpx.AsyncClient`.
- **CPU-bound bursts** (embedding, PDF parse, doc chunking): `run_in_threadpool` / a small `ProcessPoolExecutor` (the 7950X has 32 threads). fastembed's ONNX releases the GIL.
- **Long-running jobs** (deep research, batch pulls, large embeddings): tracked in a small **in-memory + SQLite `Job` registry**; progress streamed over SSE; status persisted so a run survives a page refresh, and orphaned `running` jobs are marked `interrupted` + resumable on startup.
- **Uniform job contract (grafted from Proposal 4, broker-free):** every long operation is `POST` → returns `job_id`; client subscribes to `/api/jobs/{id}/stream`. One progress primitive for every feature. Implemented with the in-process registry — ARQ+Memurai remain a documented config-flag seam only if multi-user ever arrives.
- **Scheduled jobs:** APScheduler in-process, registered declaratively per module.
- **Windows asyncio guardrails (grafted from Proposal 4):** **no `uvloop`** (POSIX-only — never add to deps; pin it `sys_platform != 'win32'` if ever used). Keep the **default Proactor event loop** — required for `asyncio.create_subprocess_exec` (the agent shell tool); do NOT force `WindowsSelectorEventLoopPolicy` or subprocess spawning raises `NotImplementedError`. Enable `LongPathsEnabled` to dodge 260-char failures with `node_modules`/onnx.

### 3.3 API conventions

- REST + JSON. `/api/kernel/*` (modules registry, settings, themes, **capabilities**, health, hardware), `/api/m/{module_id}/*` (each module's router, auto-mounted), `/api/.../stream` and `/api/jobs/{id}/stream` (SSE).
- **`/api/kernel/capabilities` contract (grafted from Proposal 3):** returns which providers/modules are live (Ollama up? remote key present? web search configured?). The frontend renders affordances from this, so a fully-offline install simply doesn't show network-dependent UI — offline-as-default-state expressed in the API, not patched into the UI.
- One `APIRouter` per module, mounted by the loader. OpenAPI is the contract; the TS client is generated.
- Single exception-handler middleware → consistent `{error, detail, code}`.
- No auth in Phase 1 (bind to `127.0.0.1` only; never `0.0.0.0`). A pluggable auth `Depends` stub exists from day one (local PIN / reverse-proxy token later is one line).

---

## 4. Model-serving layer

### 4.1 The `ModelProvider` protocol (the keystone)

"Adding a model must be trivial" is satisfied by one thin protocol every backend implements:

```python
class ModelProvider(Protocol):
    async def list_models(self) -> list[ModelInfo]: ...
    async def chat_stream(self, req: ChatRequest) -> AsyncIterator[ChatChunk]: ...
    async def embed(self, texts: list[str]) -> list[list[float]]: ...      # optional
    async def pull(self, ref: str) -> AsyncIterator[PullProgress]: ...      # optional
    def capabilities(self) -> ProviderCaps: ...   # vision? tools? ctx_len
```

A **provider registry** maps id → instance, configured in `providers` (DB) + a `providers.toml`. Chat, Agent, Compare, and Research only ever talk to this interface — swapping/adding a backend never touches feature code. **This abstraction ships in Phase 1** (even though Phase 1 only uses Ollama) — cheap now, prevents a painful refactor at Compare/Agent/Research.

### 4.2 Rollout order (Windows reality)

1. **Ollama first (Phase 1).** Already a managed Windows service; clean HTTP API (`/api/chat`, `/api/tags`, `/api/show` capabilities, `/api/pull` streaming progress, `/api/ps`). Adding a model = `ollama pull` exposed as a one-click streaming progress bar. We use a thin **native** `OllamaProvider` (`/api/chat`) for lower latency and rich pull/capability events. **Use `127.0.0.1`, never `localhost`** (Windows IPv6 resolution stall).
2. **OpenAI-compatible (`OpenAICompatProvider`)** — one class covers llama.cpp `llama-server`, vLLM, LM Studio, OpenRouter, OpenAI, and Copilot (all speak `/v1/chat/completions` SSE). Most of "support every backend" collapses to TOML config, not code. Remote ones are network-flagged (dark in offline mode).
3. **llama.cpp `llama-server`** — second *local* engine (prebuilt CUDA Windows binaries, no compile) for GGUF/quant control Ollama doesn't expose. Reuses `OpenAICompatProvider`. `--threads 16` (physical cores, not 32 — hyperthreads hurt throughput).
4. **vLLM — WSL2/remote only, opt-in, never on the Windows critical path.** Native-Windows vLLM is impractical (Triton/CUDA Linux stack). Treated as just another `openai_compat` base URL pointing into WSL — the provider abstraction means no GILD code knows it's in WSL.

### 4.3 Cookbook (Phase 2)

The Cookbook is a module with four pure/IO-separated layers:
- **Hardware probe** (`hardware.py`): `nvidia-smi --query-gpu=...--format=csv,noheader,nounits` (parse CSV, never the ASCII table; `int(float(x))`; `CREATE_NO_WINDOW` flag to stop console flashes), with `pynvml` fallback; `psutil` for CPU/RAM; PowerShell `Get-CimInstance` for CPU name (**`wmic` is removed on Win11**).
- **Sizing** (`sizing.py`, pure): `footprint = weights(params × bytes-per-weight[quant]) + KV-cache(layers, GQA kv_hidden, ctx, kv-quant) + overhead(600MiB + 6%)`. GQA-aware (modern models have far smaller KV).
- **Fit scorer** (`fit.py`, pure): classifies `fits_gpu / hybrid_offload / cpu_only / wont_run` against an **effective GPU budget = vram_total − measured idle reserve (~2.8 GiB) − 512 MiB margin ≈ 13.0 GiB**, with a 0-100 score blending headroom + quality. Computes `gpu_layers` for hybrid (`num_gpu`/`-ngl`). **Windows WDDM silent VRAM spillover** (no OOM, just 5-20× slower) is handled by using *measured* idle reserve + the safety margin + explicit `num_gpu`.
- **Catalog + serving:** versioned curated `catalog.json` (recommend offline), merged with live `/api/tags`; one-click pull via SSE progress.

Calibrated picks for THIS box: default **`qwen2.5:14b-instruct-q4_K_M`** (~10 GiB, full GPU); speed **`llama3.1:8b-q5_K_M`**; coding **`qwen2.5-coder:14b-q4_K_M`**; reach (hybrid) **`qwen2.5:32b-q4_K_M`**; big-brain batch (CPU, exploits 128 GB) **`llama3.3:70b-q4_K_M`** labeled "slow."

### 4.4 VRAM budget allocator + CPU inference tier (grafted from Proposals 3 & 4 — later phase)

A **VRAM budget allocator** in the provider router tracks resident models + KV cost against the 16 GB ceiling and decides reuse/load/evict (pairs with the fit scorer; set `OLLAMA_MAX_LOADED_MODELS`, `OLLAMA_NUM_PARALLEL`, `OLLAMA_FLASH_ATTENTION=1`). A **CPU-inference second tier** uses the 128 GB RAM to run a small model on CPU (via llama.cpp) for low-priority background work (email triage, memory summarization, research source-reading) so the 16 GB GPU stays dedicated to interactive chat latency. This is the single best exploitation of this hardware — added in a later phase, no broker required.

---

## 5. Real-time / streaming

**Decision: SSE-framed chunked HTTP via `fetch()` + `ReadableStream`** for all server→client streams (chat tokens, agent step/tool events, deep-research progress, model-pull progress, job status). Not `EventSource` (GET-only; we POST large message arrays). Not WebSockets (token flow is one-directional; "stop" is a plain POST/`AbortController`). WebSockets reserved only for genuinely bidirectional future features (live voice, collaborative docs) at `/ws/*`.

- **One typed event taxonomy** over every stream: `token`, `tool_call`, `tool_result`, `usage`, `error`, `done` (discriminated union, single source of truth in Pydantic → TS).
- **Backpressure is pull-based end-to-end:** `StreamingResponse` pulls from the async generator only as fast as Uvicorn writes the socket → a slow client naturally throttles Ollama's generation (no unbounded queues on the single-stream path). The agent fan-in uses one **bounded** `asyncio.Queue(maxsize=64)` to preserve backpressure.
- **Cancellation end-to-end:** browser `AbortController.abort()` → TCP disconnect → FastAPI `request.is_disconnected()` → `async with httpx.stream()` closes → Ollama aborts generation and frees the KV cache. Keep the Ollama call inside the response generator's call stack so cancel propagates for free.
- **Streaming pitfalls (the "why isn't it streaming" checklist):** never gzip `text/event-stream` (set `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`); never route token streams through a Next dev server or a Next Route Handler in prod (extra Node buffering hop) — browser hits FastAPI directly (dev: CORS allowlist to `127.0.0.1:3000`; prod: same-origin since FastAPI serves the export); heartbeat comments (`: keep-alive\n\n`) every ~15s during long tool/research gaps.
- **Compare** = N independent fetch streams (one per model, own `AbortController` + `streamId`); backend stateless. Concurrency is bounded by Ollama; default to small co-resident models on 16 GB.

---

## 6. Persistence & data model

**One portable `GILD_HOME` folder (grafted from Proposal 3)** under `%LOCALAPPDATA%\GILD\` (NOT OneDrive-synced Desktop/Documents — verified a OneDrive dir exists on this machine). Backup/move/uninstall = copy/delete one folder.

```
%LOCALAPPDATA%\GILD\
├─ gild.db            ← SQLite (WAL) — SOURCE OF TRUTH (+ gild.db-wal/-shm)
├─ vectors\           ← LanceDB tables (embedded)
├─ models\embed\      ← fastembed ONNX cache (offline after first fetch)
├─ blobs\ab\cd\…      ← content-addressed uploads (sha256, 2-level shard for MAX_PATH)
├─ documents\         ← editable doc bodies (.md/.html/.csv)
├─ exports\           ← *.gildbackup.zip
└─ logs\
```

| Store | Tech | Holds |
|---|---|---|
| Relational | **SQLite + SQLModel** (WAL, `busy_timeout=30000`, `synchronous=NORMAL`, `foreign_keys=ON` per-connection) | sessions, messages, documents+versions, notes, tasks, scheduled_jobs, job_runs, emails+triage, calendars+events, memory (metadata), skills, providers, models, presets, accounts, settings, themes, hardware_profiles, research runs/steps/sources, compare runs/entries, vector_index, schema_meta |
| Vector | **LanceDB embedded** (`./vectors`) | memory, message chunks, doc chunks, email chunks, research source chunks, note bodies |
| Keyword | **SQLite FTS5** (in gild.db, trigger-synced) | the keyword half of hybrid retrieval |
| Blob | filesystem (sha256-addressed) | uploads (PDF/image), exports |

**Decision: LanceDB over ChromaDB (grafted from Proposal 3, verified the safest Windows path).** ChromaDB drags in `onnxruntime` + (historically) `hnswlib`-MSVC build pain — the single most likely Windows install failure. LanceDB ships clean prebuilt Rust/PyArrow wheels with no compilation and no onnxruntime entanglement, and stores vectors as files inside `GILD_HOME`. **Kept behind a `VectorStore` interface** with ChromaDB as a config-flag fallback (the brief invited improving the references). **One caveat resolved:** we use **SQLite FTS5** (the Ship-Fast choice — zero new dependency) for the keyword half, NOT Tantivy (Judge 3 flagged Tantivy as a self-inflicted Windows build hazard with no wheel on this uv+Store-Python box; LanceDB's own FTS makes it redundant anyway).

**Embeddings: fastembed (ONNX CPU) `BAAI/bge-small-en-v1.5` (384-dim).** No torch, no CUDA — keeps the 16 GB VRAM 100% for the LLM; CPU embedding on the 7950X is plenty fast. Pin **`onnxruntime` (CPU)**, never `onnxruntime-gpu` (missing-CUDA-DLL import crash). Models cached into `GILD_HOME` (offline after first fetch). For pure-Ollama-only deployments, embedding-via-Ollama (`nomic-embed-text`) is an alternate path behind the same `embed()` provider call — but fastembed/LanceDB is the default because it has no Ollama-uptime dependency for memory.

**Load-bearing invariant:** SQLite is truth; LanceDB + FTS5 are derived, rebuildable indexes. Every vector row carries its SQLite PK; a `vector_index` table records what's embedded with which model/dim so a model swap triggers an incremental reindex with zero data loss. Vectors are written **only** through a service that wraps the SQLite txn; a startup reconciler re-embeds any rows missing an index entry.

**Conventions:** ULID string PKs (time-sortable, merge-safe for import/export); ISO-8601 UTC text timestamps; `deleted_at` soft-delete on user content; JSON columns for evolving blobs; secrets via **`keyring` → Windows Credential Manager** (rows store an opaque `secret_ref`, never plaintext; backups omit secrets by default). Backup = checkpoint WAL + SQLite online `backup()` API (never `shutil.copy` a live WAL DB) → zip db + blobs + manifest; LanceDB is rebuilt on import.

---

## 7. Agent / tool layer & memory (Phase 3)

### 7.1 Agent

**Decision: a small, explicit ReAct loop on native tool-calling — no LangChain/LlamaIndex.** The loop is ~150 legible lines we own (opencode philosophy): model turn → if tool call(s), validate + dispatch → feed results back → repeat until final answer or `max_steps` (bounded, never burns the GPU). Every step emits an SSE event so the UI shows the agent thinking/acting live.

**Reliable tool calls from local models — three tiers, auto-detected per model and cached:** Tier A native tool-calling (`/api/chat` `tools=[...]`; `llama3.2`/`qwen2.5` etc.); Tier B JSON-schema structured output (`format=<schema>` with a single tool-envelope schema using an `enum` of tool names — what makes small models reliable); Tier C prompted-JSON + tolerant fenced-block extraction. The starter `llama3.2:3b` is Tier A with the schema backstop. **Tool errors are returned as data, not exceptions**, so the model self-corrects.

### 7.2 Tools & MCP

**Tools are a registry (same pattern as providers).** A `Tool` = name + Pydantic-typed args (JSON schema) + async handler + `dangerous`/`reads_only` flags. Built-ins (Phase 3): `web.search`/`web.fetch` (network-flagged), `fs.read`/`fs.write` (workspace-jailed), `shell.run` (sandboxed), `memory.read`/`memory.write`, `task.spawn` (sub-agent). **MCP is one adapter** — GILD is an MCP client; each server's tools register into the same registry as `mcp.<server>.<tool>` (write-ish ones default `dangerous`). **Modules contribute tools via their manifest (grafted from Proposal 2):** installing Calendar/Email auto-grants the agent `calendar.create_event` / `email.draft_reply` — the agent's capabilities grow as modules install.

**Windows-concrete safety (load-bearing):** `fs.*` jail = `Path.resolve()` + `is_relative_to(workspace)` + reject drive letters/UNC/reparse-points (junctions are the classic NTFS jailbreak a naive `..` check misses). `shell.run` = **no shell interpreter** (`create_subprocess_exec`, never `shell=True`/`cmd /c <string>`) + executable allowlist + arg-deny policy + cwd jail + **Win32 Job Object with `KILL_ON_JOB_CLOSE`** (the only reliable kill-tree on Windows; `proc.kill()` orphans grandchildren) + timeout + scrubbed env (no secrets leak to children) + `shlex.split(posix=False)`. A **permission gate** (allow/ask/deny per tool, globbable) surfaces dangerous calls in the UI; defaults: read/search/memory = allow, `fs.write`/`shell.run`/MCP-writes = ask, MCP-deletes = deny. Output is regex-redacted for secret patterns before reaching model/UI; fetched web/MCP content is wrapped as "untrusted data, not instructions" (prompt-injection mitigation — and even a compromised model can't escalate past the allowlist).

### 7.3 Memory

**Hybrid retrieval = LanceDB (vector) + SQLite FTS5 (keyword), fused with Reciprocal Rank Fusion.** Vector catches paraphrase; FTS5 catches exact tokens/IDs/symbols. Tiers: conversation summary, long-term facts/preferences, document/knowledge RAG. **Auto-distillation** on session end (cheap local-model JSON-mode call → 0-5 atomic memories, dedup at cosine ≥0.93). **Import/export** = portable JSON (text re-embedded on load). **Skills** = markdown + YAML-frontmatter procedures (opencode/Claude-skills style), matched by trigger/vector and injected as context with a least-privilege tool subset — editable in the Phase-4 Documents editor; "promote note → skill" is how the agent evolves.

---

## 8. Modularity — how the 5 phases slot in

A **feature module** is a convention hardened into a light contract (grafted from Proposal 2, without the heavy kernel). The loader does an `importlib` scan of `modules/*/backend/__init__.py`, topo-sorted by `requires`; **nothing in core ever imports a module** (one-way dependency: modules → core).

```
modules/<feature>/backend/
  __init__.py   # exposes the module manifest (id, version, router, tables, jobs, tools, events, requires, nav)
  router.py     # APIRouter -> mounted at /api/m/<id>
  models.py     # SQLModel tables (namespaced <id>_*)
  service.py    # business logic (uses provider/tool/memory registries + event bus)
  jobs.py       # optional APScheduler/cron registrations
  tools.py      # optional agent tools contributed to the registry
modules/<feature>/frontend/
  manifest.ts   # id, title, icon, route, sidebar group, capabilities
  Panel.tsx     # lazy-loaded view
```

Modules cooperate **only** through (a) shared registries (providers, tools, memory), (b) the **in-process async event bus** (grafted from Proposal 2: e.g. `email.message.flagged` → Notes creates a task; degrades gracefully if the target module is absent), and (c) the DB — never by importing each other's internals. An import-linter rule enforces this. The **contract is internal and versioned** (with a conformance test) until ~5 real modules have shaped it; only then frozen for any community use (grafted from Proposal 2's discipline against premature lock-in).

| Phase | Modules added | New infra |
|---|---|---|
| 1 — Shell | `chat`, `settings`/providers, theme system, app shell, **PWA offline shell**, capabilities + offline kill-switch spine, provider abstraction, job/SSE pattern | Ollama + SQLite only |
| 2 — Cookbook | `cookbook` (VRAM scan, fit, one-click pull) | `nvidia-smi`/pynvml/psutil only |
| 3 — Memory + Agent | `memory`, `agent`, tool registry, MCP adapter | LanceDB + fastembed (embedded) |
| 4 — Documents + Compare | `documents` (CodeMirror + AI diff), `compare` | none |
| 5 — Productivity + Research | `notes`, `tasks`, `calendar`, `research`, scheduler | APScheduler (in-proc) |
| Later | `email` (IMAP/SMTP), image/theme editor, VRAM allocator + CPU inference tier | none new (stdlib imaplib/aiosmtplib) |

**Roadmap refinements baked in:** the provider abstraction, the job/SSE-event pattern, the capabilities + offline-kill-switch spine, **and the PWA offline shell** all land in Phase 1 — cheap upfront, identity-defining, and they prevent painful refactors at Compare/Agent/Research.

---

## 9. Dev workflow on Windows 11 (this machine)

Verified live: Node/Ollama/uv are **not yet on PATH** (still installing — a fresh shell is required after winget finishes); Python is the **Store build** at `WindowsApps`; GPU is RTX 4080 SUPER (16376 MiB, ~2.8 GiB idle); a **OneDrive dir exists** at the user root.

- **Do not fight the Store Python.** `uv python install 3.12` provisions a clean standalone CPython; `uv venv` + `uv pip install -e .` — removes the venv-path and onnx-build class of bugs in one move. Resolve the agent's `python` to the project venv `Scripts\python.exe`, not the Store shim.
- **Move the repo OFF Desktop/OneDrive** to `C:\dev\GILD` before scaffolding (OneDrive reparse points corrupt `node_modules`/`.next` and cause random `EPERM`/HMR breakage — the #1 Windows `next dev` instability). Enable `LongPathsEnabled` + `git config --global core.longpaths true`.
- **Dev:** `uv run uvicorn gild.main:app --reload --port 8000` (T1), `npm run dev` (T2, proxies `/api`→:8000 via rewrites for single-origin), Ollama already a service (verify `curl 127.0.0.1:11434/api/tags`). A `tasks.ps1`/`gild dev` wrapper launches both.
- **Run:** `npm run build` (static export into `backend/gild/static`) → `uv run uvicorn gild.main:app --port 8000` serves API + UI on one port; a `gild.bat` opens the browser. Optional later: a tiny pystray tray app for the ChatGPT-desktop feel (no Electron).
- **Quality gates:** `ruff` + `pytest` (provider mocks, pure fit-score/sizing functions, memory RRF), `eslint`/`prettier`/`tsc --noEmit`, generated TS client in CI. No Docker required on Windows.

---

## 10. Risks (carried from the winning proposal + graft-aware)

See the structured `risks` list. Headlines: `backdrop-filter` perf (capped + lite mode + rAF coalescing); SQLite write contention (WAL + serialized async writes + short txns); broker-free durability (SQLite-checkpointed resumable jobs); Windows install landmines (uv standalone CPython, LanceDB, CPU onnxruntime, vLLM-off-critical-path); module monolith drift (import-linter + registry-only coupling). Every layer is boring, well-supported, locally owned, and Windows-honest — the fastest credible path to a gorgeous Phase 1 and the lowest-maintenance road to Phase 5.
