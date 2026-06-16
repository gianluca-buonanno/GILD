# GILD — Phase 1 Plan (The Shell)

## Stack decisions
- **Topology** -> **Two processes in dev (Next :3000 + FastAPI :8000), ONE in run mode (FastAPI serves Next static export). Ollama is the only other local service. No Redis/broker, no Docker requirement.**  
  Unanimous winning spine. Embedding all data stores in the FastAPI process is the strongest Windows-robustness story; broker-based concurrency is machinery a single user seldom triggers and it tanks Phase-1 velocity.
- **Frontend framework** -> **Next.js 15 (App Router, React 19, TypeScript strict) with output:'export'**  
  Single-user local SPA; static export means zero Node at runtime and one prod process. The 'no Route Handlers' constraint is a feature since all logic lives in FastAPI.
- **Styling** -> **Tailwind CSS v4 (@import tailwindcss, @theme inline, @utility) + CSS custom-property design tokens**  
  CSS-first config is perfect for a token-driven dual theme. @theme inline is required so utilities resolve the current theme's variable at runtime, not the aqua value baked at build.
- **Animation** -> **Motion v12 (package 'motion', import from 'motion/react') — NOT legacy framer-motion**  
  The package was renamed; framer-motion is in maintenance. Spring physics + layout/shared-element + gestures + AnimatePresence; CSS for the 90% (hover gloss, sheen), Motion for the 10%.
- **Streaming** -> **SSE-framed chunked HTTP via fetch() + ReadableStream; typed event union (token/tool_call/tool_result/usage/error/done)**  
  One-directional token flow needs POST bodies (rules out EventSource) and no duplex (rules out WebSockets). Pull-based backpressure throttles the GPU automatically; AbortController cancellation frees the KV cache end-to-end.
- **Frontend perf** -> **rAF token coalescing into a memoized streaming leaf; capped backdrop-filter (~3-4 surfaces); transform/opacity-only; react-virtual; data-perf=lite fallback**  
  Grafted from Proposal 4 — the concrete technique that keeps a 4000-token stream at 60fps without re-rendering the chat list; the blur budget prevents glassmorphism jank, especially on the PWA.
- **Backend framework** -> **FastAPI 0.115.x on Uvicorn 0.34.x [standard], async-first, Pydantic v2**  
  Async-native, OpenAPI auto-generates a typed TS client. [standard] gives watchfiles (good Windows reload) + httptools.
- **Relational DB** -> **SQLite (WAL, busy_timeout=30000, synchronous=NORMAL, FK on per-connection) via SQLModel 0.0.22 + aiosqlite; Alembic with render_as_batch**  
  Embedded, zero-admin, single-file backup, correct for one user on a 128 GB box. SQLModel = one class for table + API schema. The file IS the backup.
- **Vector store** -> **LanceDB (embedded) behind a VectorStore interface; ChromaDB as a config-flag fallback**  
  Grafted from Proposal 3 (verified safest Windows path): clean prebuilt Rust/PyArrow wheels, no onnxruntime/hnswlib-MSVC build pain — de-risks the single most likely Windows install failure. The brief invited improving the references.
- **Keyword search** -> **SQLite FTS5 (in gild.db, trigger-synced) for the hybrid-retrieval keyword half**  
  Zero new dependency (Ship-Fast choice). Deliberately NOT Tantivy — Judge 3 verified it can build-from-source needing Rust on this uv+Store-Python box; LanceDB's own FTS makes it redundant.
- **Embeddings** -> **fastembed (ONNX CPU) BAAI/bge-small-en-v1.5 (384-dim); onnxruntime pinned CPU (never -gpu)**  
  No torch/CUDA — keeps all 16 GB VRAM for the LLM; fast on the 7950X. Offline after first model fetch. Embedding-via-Ollama (nomic-embed-text) is an alternate behind the same provider.embed().
- **Model serving** -> **ModelProvider protocol; native OllamaProvider first; one OpenAICompatProvider for llama.cpp/vLLM/OpenRouter/OpenAI/Copilot; vLLM WSL-only opt-in**  
  Adding a model stays trivial; most backends collapse to TOML config. vLLM has no native-Windows support so it never touches the critical path. Abstraction ships in Phase 1.
- **Background jobs / scheduler** -> **In-process asyncio Job registry (POST→job_id→/jobs/{id}/stream) + APScheduler (SQLAlchemy jobstore). No Celery/Redis.**  
  Single-user reality; broker is YAGNI. Job state persisted to SQLite so runs survive refresh/crash (resumable). ARQ+Memurai remain a documented config-flag seam if multi-user ever arrives.
- **Agent** -> **Custom bounded ReAct loop on native tool-calling, 3-tier reliability (native → JSON-schema → prompted-JSON); no LangChain/LlamaIndex**  
  opencode philosophy — a legible ~150-line loop we own. The JSON-schema tier with an enum of tool names is what makes small local models (incl. llama3.2:3b) reliable. Tool errors are data, not exceptions.
- **Tools & MCP** -> **Tool registry (Pydantic-typed args + dangerous flag) + MCP client adapter; modules contribute tools via manifest**  
  Same registry pattern as providers. Installing Calendar/Email auto-grows the agent's capabilities (grafted from Proposal 2). One unified tool list for the model.
- **Shell/FS safety (Windows)** -> **create_subprocess_exec (no shell), executable allowlist + arg-deny, Win32 Job Object KILL_ON_JOB_CLOSE, path jail rejecting drive/UNC/reparse-points, permission gate**  
  Job Objects are the only reliable kill-tree on Windows (proc.kill orphans grandchildren); reparse-point rejection blocks the classic NTFS junction jailbreak. Real sandboxing primitives that exist natively.
- **Memory retrieval** -> **LanceDB (vector) + SQLite FTS5 (keyword) fused with Reciprocal Rank Fusion; auto-distillation on session end; portable JSON import/export**  
  Vector catches paraphrase, FTS5 catches exact tokens/IDs; RRF fuses without tuning. SQLite is truth, vectors are rebuildable indexes carrying the SQLite PK.
- **Persistence layout** -> **One portable GILD_HOME under %LOCALAPPDATA%\GILD (NOT OneDrive); ULID PKs; ISO-8601 UTC; secrets via keyring→Windows Credential Manager**  
  Grafted from Proposal 3 — backup/move/uninstall is one folder. %LOCALAPPDATA% avoids OneDrive sync corruption (verified a OneDrive dir exists on this machine). Secrets never in plaintext/backups.
- **Privacy mechanism** -> **httpx-layer offline kill-switch (refuses non-loopback hosts) + /api/kernel/capabilities contract driving the UI**  
  Grafted from Proposal 3 — makes privacy a verifiable system property, not a promise; offline becomes the default code path (network modules dark-by-default as an intentional state).
- **Modularity** -> **Self-registering modules (importlib scan, topo-sorted by requires); core never imports a module; in-process event bus + shared registries; sidebar from module registry**  
  Hardens the Ship-Fast module convention with Proposal 2's dependency-inversion and event bus (graceful degradation when a module is absent) without the heavy kernel/Redis/Tauri weight. Contract internal+versioned until ~5 modules shape it.
- **Python env mgmt** -> **uv (provisions standalone CPython 3.12, not the Store build)**  
  The Store Python at WindowsApps causes venv-path and onnx-build bugs (verified base_prefix under Program Files\WindowsApps). uv-provisioned CPython removes that whole bug class.
- **PWA** -> **Serwist (@serwist/next) offline shell in Phase 1**  
  'Installable + works on a plane' is the product identity; retrofitting a service worker late is painful (grafted from Proposal 3).

## Directory layout

```
C:\dev\GILD\                          # RELOCATE here from Desktop (OneDrive corrupts node_modules/.next)
├─ backend\
│  ├─ pyproject.toml                  # deps; managed by uv
│  ├─ uv.lock
│  ├─ alembic.ini
│  ├─ migrations\
│  │  ├─ env.py                       # render_as_batch=True; imports all SQLModel metadata
│  │  └─ versions\                    # one revision per phase; FTS5 vtables hand-written
│  └─ gild\
│     ├─ main.py                      # FastAPI app, lifespan (httpx client, engine, scheduler), module loader, static mount
│     ├─ paths.py                     # GILD_HOME resolution (%LOCALAPPDATA%\GILD), dir creation
│     ├─ config.py                    # pydantic-settings; offline flag, provider config
│     ├─ kernel\
│     │  ├─ loader.py                 # importlib scan of modules/*, topo-sort by requires, mount routers
│     │  ├─ registry.py              # ToolRegistry, ProviderRegistry
│     │  ├─ events.py                # in-process async pub/sub event bus
│     │  ├─ jobs.py                  # in-process Job registry (POST->job_id->SSE), APScheduler wiring
│     │  ├─ capabilities.py          # /api/kernel/capabilities (drives UI offline-as-default)
│     │  └─ routes.py                # /api/kernel/* (modules, settings, themes, health, hardware)
│     ├─ db\
│     │  ├─ engine.py                # async engine + PRAGMA event (WAL, FK, busy_timeout)
│     │  ├─ base.py                  # ULID/timestamp mixin
│     │  └─ migrate.py               # upgrade_to_head() at boot
│     ├─ vector\
│     │  ├─ store.py                 # VectorStore interface + LanceStore (default) + ChromaStore (fallback)
│     │  ├─ embed.py                 # fastembed (ONNX CPU) bge-small; or Ollama embed
│     │  └─ recall.py               # hybrid LanceDB + FTS5, RRF fusion
│     ├─ providers\
│     │  ├─ base.py                  # ModelProvider Protocol, ChatRequest/ChatChunk
│     │  ├─ ollama.py               # native OllamaProvider (/api/chat, /api/pull, /api/show)
│     │  └─ openai_compat.py        # llama.cpp / vLLM / OpenRouter / OpenAI / Copilot
│     ├─ streaming\
│     │  ├─ schema.py               # typed SSE frame union (Pydantic)
│     │  └─ sse.py                  # sse() framing helper, heartbeat
│     ├─ secrets.py                  # keyring -> Windows Credential Manager wrapper
│     ├─ static\                     # <- Next 'output: export' lands here for run mode
│     └─ modules\
│        ├─ chat\backend\           # Phase 1: __init__.py(manifest), router.py, models.py, service.py
│        ├─ cookbook\backend\       # Phase 2: hardware.py, sizing.py(pure), fit.py(pure), catalog.py, serving\{ollama,llamacpp}.py, data\catalog.json
│        ├─ memory\backend\         # Phase 3
│        ├─ agent\backend\          # Phase 3: loop.py, tool.py, capability.py, envelope.py, fs_jail.py, shell.py, permissions.py, mcp_client.py, mcp_adapter.py, skills.py
│        ├─ documents\backend\      # Phase 4
│        ├─ compare\backend\        # Phase 4
│        ├─ notes\backend\          # Phase 5
│        ├─ tasks\backend\          # Phase 5
│        ├─ research\backend\       # Phase 5
│        ├─ calendar\backend\       # Later
│        └─ email\backend\          # Later
├─ frontend\
│  ├─ package.json                   # next, react, motion, next-themes, tanstack-query, zustand, codemirror, serwist, clsx, tailwind-merge
│  ├─ next.config.mjs                # output:'export'; dev rewrites /api -> 127.0.0.1:8000
│  ├─ postcss.config.mjs             # @tailwindcss/postcss
│  ├─ app\
│  │  ├─ layout.tsx                  # <html data-theme="aqua">, ThemeProvider, no-FOUC, --bg-base
│  │  ├─ globals.css                 # @import tailwindcss; @theme inline; imports tokens + glass
│  │  └─ (modules)\<feature>\        # one route group per module (lazy Panel.tsx)
│  ├─ styles\
│  │  ├─ tokens.aqua.css             # :root[data-theme=aqua] (DEFAULT)
│  │  ├─ tokens.dark.css             # :root[data-theme=dark]
│  │  └─ glass.css                   # @utility glass / glass-gloss / glass-grain / glass-sheen
│  ├─ components\
│  │  ├─ glass\{GlassPanel,GlassSidebar,GlassButton,GlassInput}.tsx
│  │  └─ theme\{ThemeProvider,ThemeToggle}.tsx
│  └─ lib\
│     ├─ cn.ts                       # clsx + tailwind-merge
│     ├─ motion.ts                   # SNAPPY/SMOOTH spring presets, panelReveal variants
│     ├─ perf.ts                     # data-perf=lite detection
│     └─ streaming\{frames.ts,parseSSE.ts,useChatStream.ts,useCompare.ts}  # rAF-coalesced
├─ config\
│  ├─ providers.toml                 # declarative provider config (base_url, api_key_env)
│  ├─ mcp.json                       # MCP server config (Phase 3)
│  └─ secrets.env                    # gitignored
├─ tasks.ps1                         # setup | dev | build | run | test | lint
└─ README.md

# Runtime data (NOT in repo):
%LOCALAPPDATA%\GILD\  ->  gild.db (+ -wal/-shm), vectors\ (LanceDB), models\embed\, blobs\, documents\, exports\, logs\
```

## Setup steps
1. RELOCATE the repo off OneDrive: move C:\Users\Owner\Desktop\GILD to C:\dev\GILD (Desktop is OneDrive-synced on this machine; OneDrive reparse points corrupt node_modules/.next and break next dev HMR). All subsequent commands assume C:\dev\GILD.
2. Enable long paths once (admin PowerShell): New-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name 'LongPathsEnabled' -Value 1 -PropertyType DWORD -Force ; then: git config --global core.longpaths true
3. Open a FRESH PowerShell (the current shell predates the winget installs — Node/Ollama/uv are NOT yet on PATH until you restart the terminal). Verify: node --version ; npm --version ; ollama --version ; uv --version ; nvidia-smi --query-gpu=name,memory.total --format=csv,noheader (expect RTX 4080 SUPER / 16376). If any of node/ollama/uv are still missing, re-run: winget install OpenJS.NodeJS.LTS Ollama.Ollama astral-sh.uv
4. Provision a clean standalone CPython via uv (do NOT use the Windows Store Python at WindowsApps — verified base_prefix under Program Files\WindowsApps, which causes venv/onnx bugs): uv python install 3.12
5. Create the backend venv with uv and install deps: cd C:\dev\GILD\backend ; uv venv --python 3.12 ; uv pip install -e . (pyproject deps: fastapi, uvicorn[standard], sqlmodel, aiosqlite, alembic, httpx, pydantic, pydantic-settings, lancedb, fastembed, onnxruntime (CPU), apscheduler, pynvml, psutil, python-ulid, keyring, ollama, mcp, pywin32, orjson). Note: do NOT add uvloop (POSIX-only).
6. Install frontend deps: cd C:\dev\GILD\frontend ; npm install (next, react, react-dom, motion, next-themes, @tanstack/react-query, @tanstack/react-virtual, zustand, @uiw/react-codemirror, react-markdown, shiki, @serwist/next, clsx, tailwind-merge ; dev: tailwindcss@4, @tailwindcss/postcss, postcss, typescript, eslint, prettier).
7. Confirm Ollama is running as a Windows service and reachable on loopback: Invoke-WebRequest http://127.0.0.1:11434/api/tags (use 127.0.0.1, not localhost, to avoid Windows IPv6 resolution stalls).
8. Pull the starter chat model: ollama pull llama3.2:3b (Tier-A native tool-calling; small enough for instant first-run on 16 GB).
9. Optional now / required by Phase 3 (harmless to pre-pull): ollama pull nomic-embed-text (alternate embedding path). fastembed's bge-small ONNX model auto-downloads to %LOCALAPPDATA%\GILD\models\embed on first memory use.
10. Set Ollama service env vars (then restart the Ollama service) for the 16 GB card: OLLAMA_FLASH_ATTENTION=1, OLLAMA_MAX_LOADED_MODELS=3, OLLAMA_NUM_PARALLEL=2, OLLAMA_KEEP_ALIVE=10m. Set as user/machine environment variables (the service is separate from your terminal).

## Phase 1 tasks

### P1-01 — Relocate repo, scaffold monorepo skeleton, tasks.ps1

Move to C:\dev\GILD. Create backend/ and frontend/ trees per the directory layout. Write tasks.ps1 with setup/dev/build/run/test/lint verbs (dev launches uvicorn --reload and next dev). Add .gitignore (.venv, node_modules, .next, config/secrets.env, GILD_HOME never in repo). git init.

_Files:_ `C:\dev\GILD\tasks.ps1`, `C:\dev\GILD\.gitignore`, `C:\dev\GILD\README.md`

### P1-02 — Backend: uv project, FastAPI app, GILD_HOME paths, settings

pyproject.toml with pinned deps. paths.py resolves GILD_HOME=%LOCALAPPDATA%\GILD and creates subdirs. config.py via pydantic-settings (offline flag default False, ollama base_url=http://127.0.0.1:11434). main.py: FastAPI(title='GILD') with lifespan that opens/closes the shared httpx.AsyncClient, creates the SQLite engine, starts APScheduler, and runs the module loader.

_Files:_ `C:\dev\GILD\backend\pyproject.toml`, `C:\dev\GILD\backend\gild\main.py`, `C:\dev\GILD\backend\gild\paths.py`, `C:\dev\GILD\backend\gild\config.py`

### P1-03 — Backend: SQLite engine with WAL PRAGMAs + ULID/timestamp base + Alembic

db/engine.py: create_async_engine (sqlite+aiosqlite), @event.listens_for(connect) setting journal_mode=WAL, foreign_keys=ON, busy_timeout=30000, synchronous=NORMAL. db/base.py: Base mixin with ULID PK + ISO-8601 created_at/updated_at. Alembic env.py with render_as_batch=True; migrate.py upgrade_to_head() called at boot before serving.

_Files:_ `C:\dev\GILD\backend\gild\db\engine.py`, `C:\dev\GILD\backend\gild\db\base.py`, `C:\dev\GILD\backend\migrations\env.py`, `C:\dev\GILD\backend\gild\db\migrate.py`

### P1-04 — Backend: ModelProvider protocol + native OllamaProvider

providers/base.py: ModelProvider Protocol (list_models, chat_stream->AsyncIterator[ChatChunk], embed, pull, capabilities) + ChatRequest/ChatChunk/ModelInfo. providers/ollama.py: OllamaProvider using the shared httpx client against /api/chat (stream=True, parse NDJSON), /api/tags, /api/show. ProviderRegistry in kernel/registry.py seeded with Ollama. Use 127.0.0.1.

_Files:_ `C:\dev\GILD\backend\gild\providers\base.py`, `C:\dev\GILD\backend\gild\providers\ollama.py`, `C:\dev\GILD\backend\gild\kernel\registry.py`

### P1-05 — Backend: SSE streaming layer (typed frames, offline kill-switch)

streaming/schema.py: Pydantic discriminated union (TokenFrame/UsageFrame/ErrorFrame/DoneFrame; ToolCall/ToolResult stubs for Phase 3). streaming/sse.py: sse(event,model)->bytes framing + SSE_HEADERS (Content-Type text/event-stream, Cache-Control no-cache,no-transform, X-Accel-Buffering no) + heartbeat. Wrap the shared httpx client so any non-loopback host is refused when config.offline is True.

_Files:_ `C:\dev\GILD\backend\gild\streaming\schema.py`, `C:\dev\GILD\backend\gild\streaming\sse.py`

### P1-06 — Backend: chat module (router + models + service, streaming endpoint)

modules/chat/backend: models.py (Session, Message SQLModel, namespaced chat_*), service.py (persist session/messages), router.py POST /api/m/chat/stream -> StreamingResponse yielding SSE token frames from OllamaProvider.chat_stream, checking request.is_disconnected() each chunk to cancel + free KV cache, persisting the final message. __init__.py exposes the module manifest (id, router, tables, nav={label:'Chat',icon,group:'core'}).

_Files:_ `C:\dev\GILD\backend\gild\modules\chat\backend\router.py`, `C:\dev\GILD\backend\gild\modules\chat\backend\models.py`, `C:\dev\GILD\backend\gild\modules\chat\backend\service.py`, `C:\dev\GILD\backend\gild\modules\chat\backend\__init__.py`

### P1-07 — Backend: module loader, kernel routes, capabilities, job registry stub

kernel/loader.py: importlib scan of modules/*/backend/__init__.py, topo-sort by requires, app.include_router(prefix=/api/m/<id>), collect tables/nav. kernel/routes.py: GET /api/kernel/modules (powers the sidebar), /settings, /themes, /health, /hardware. kernel/capabilities.py: GET /api/kernel/capabilities (ollama up? offline?). kernel/jobs.py: in-process Job registry + GET /api/jobs/{id}/stream pattern (stub, used heavily Phase 2+).

_Files:_ `C:\dev\GILD\backend\gild\kernel\loader.py`, `C:\dev\GILD\backend\gild\kernel\routes.py`, `C:\dev\GILD\backend\gild\kernel\capabilities.py`, `C:\dev\GILD\backend\gild\kernel\jobs.py`

### P1-08 — Frontend: Next 15 export project, single-origin dev proxy, PostCSS/Tailwind v4

next.config.mjs: output:'export', dev rewrites /api/:path* -> http://127.0.0.1:8000/api/:path*. postcss.config.mjs with @tailwindcss/postcss. tsconfig strict. Confirm build output goes to backend/gild/static for run mode.

_Files:_ `C:\dev\GILD\frontend\next.config.mjs`, `C:\dev\GILD\frontend\postcss.config.mjs`, `C:\dev\GILD\frontend\package.json`, `C:\dev\GILD\frontend\tsconfig.json`

### P1-09 — Frontend: design-token system (aqua default + dark) wired to Tailwind v4

styles/tokens.aqua.css (:root[data-theme=aqua], DEFAULT — bright aqua --bg-base gradient, --glass-fill/stroke/blur, --gloss-top, --accent, text tokens). styles/tokens.dark.css (same names, dark liquid-glass values). globals.css: @import tailwindcss; @theme inline re-declaring semantic tokens as var() so utilities flip at runtime; --ease/--duration tokens.

_Files:_ `C:\dev\GILD\frontend\styles\tokens.aqua.css`, `C:\dev\GILD\frontend\styles\tokens.dark.css`, `C:\dev\GILD\frontend\app\globals.css`

### P1-10 — Frontend: glass primitives (.glass utilities) + GlassPanel/GlassButton

styles/glass.css: @utility glass (fill + backdrop-filter blur saturate + rim + inner-light shadow + isolation/contain), glass-gloss (::before top sheen), glass-grain (feTurbulence data-URI noise), glass-sheen (hover-only, @media hover:hover). lib/cn.ts (clsx+tailwind-merge), lib/motion.ts (SNAPPY/SMOOTH presets), lib/perf.ts (data-perf=lite). components/glass/GlassPanel.tsx + GlassButton.tsx.

_Files:_ `C:\dev\GILD\frontend\styles\glass.css`, `C:\dev\GILD\frontend\lib\cn.ts`, `C:\dev\GILD\frontend\lib\motion.ts`, `C:\dev\GILD\frontend\components\glass\GlassPanel.tsx`, `C:\dev\GILD\frontend\components\glass\GlassButton.tsx`

### P1-11 — Frontend: ThemeProvider (no-FOUC) + ThemeToggle + root layout + registry-driven sidebar

components/theme/ThemeProvider.tsx (next-themes attribute=data-theme, defaultTheme=aqua, themes=[aqua,dark], disableTransitionOnChange; calls applyPerfMode). ThemeToggle.tsx. app/layout.tsx (<html data-theme=aqua suppressHydrationWarning>, --bg-base body, ThemeProvider). components/glass/GlassSidebar.tsx renders nav from GET /api/kernel/modules with a Motion layoutId active pill.

_Files:_ `C:\dev\GILD\frontend\components\theme\ThemeProvider.tsx`, `C:\dev\GILD\frontend\components\theme\ThemeToggle.tsx`, `C:\dev\GILD\frontend\app\layout.tsx`, `C:\dev\GILD\frontend\components\glass\GlassSidebar.tsx`

### P1-12 — Frontend: SSE-over-fetch streaming client with rAF token coalescing

lib/streaming/frames.ts (TS mirror of schema.py union). parseSSE.ts (fetch ReadableStream reader splitting on \n\n, yields Frame). useChatStream.ts: send(model,messages) POSTs /api/m/chat/stream with AbortController; BUFFER tokens and flush once per requestAnimationFrame; expose stop(). Reconcile missing 'done' as error. Render into a memoized streaming-message leaf so the chat list never re-renders.

_Files:_ `C:\dev\GILD\frontend\lib\streaming\frames.ts`, `C:\dev\GILD\frontend\lib\streaming\parseSSE.ts`, `C:\dev\GILD\frontend\lib\streaming\useChatStream.ts`

### P1-13 — Frontend: Chat page (glass bubbles, markdown, Stop button)

app/(modules)/chat/Panel.tsx: model picker (from /api/m chat models), message list (react-virtual, non-blurred bubbles), composer, Stop button while streaming. Streaming assistant bubble renders react-markdown + Shiki from the coalesced text. Lazy-loaded via next/dynamic from the sidebar route.

_Files:_ `C:\dev\GILD\frontend\app\(modules)\chat\Panel.tsx`, `C:\dev\GILD\frontend\components\glass\GlassInput.tsx`

### P1-14 — PWA offline shell (Serwist)

Integrate @serwist/next: manifest.json (name, icons, theme-color per theme, display=standalone), service worker precaching the static shell + runtime caching for API GETs. Verify installability and offline shell load. viewport-fit=cover + safe-area insets.

_Files:_ `C:\dev\GILD\frontend\app\manifest.ts`, `C:\dev\GILD\frontend\app\sw.ts`, `C:\dev\GILD\frontend\next.config.mjs`

### P1-15 — Run-mode build + serve verification + smoke test

tasks.ps1 build: npm run build (export to backend/gild/static) then mount StaticFiles at / in main.py (after /api routes). tasks.ps1 run: uvicorn on :8000 serving API+UI. Add a pytest that mocks OllamaProvider.chat_stream and asserts the chat endpoint emits well-formed SSE token+done frames. Manual: open http://127.0.0.1:8000, send a message, confirm end-to-end token stream + Stop.

_Files:_ `C:\dev\GILD\backend\gild\main.py`, `C:\dev\GILD\backend\tests\test_chat_stream.py`, `C:\dev\GILD\tasks.ps1`

## Acceptance criteria
- [ ] From C:\dev\GILD (off OneDrive), `tasks.ps1 dev` starts uvicorn (:8000) + next dev (:3000); the browser at :3000 proxies /api to :8000 with no CORS errors.
- [ ] `tasks.ps1 build` produces a Next static export into backend/gild/static, and `tasks.ps1 run` serves BOTH the UI and API on http://127.0.0.1:8000 as a single process (no Node at runtime).
- [ ] The app loads with the BRIGHT AQUA Frutiger Aero theme by default — animated aqua gradient background, glossy translucent glass panels with top-sheen gloss and soft depth — with zero flash-of-unstyled-content on reload in either theme.
- [ ] Typing a message and sending streams Ollama (llama3.2:3b) tokens end-to-end: browser fetch/ReadableStream <- FastAPI SSE <- Ollama /api/chat, rendered token-by-token into a glass chat bubble.
- [ ] Token rendering stays at a locked 60fps for a multi-thousand-token answer (rAF-coalesced flush into a memoized leaf; the rest of the chat list does not re-render).
- [ ] The Stop button aborts generation: AbortController -> TCP disconnect -> FastAPI request.is_disconnected() -> httpx stream closes -> Ollama stops and frees the KV cache.
- [ ] The theme toggle flips data-theme on <html> and re-skins the ENTIRE app (aqua <-> dark liquid glass) instantly with zero component changes, using only the shared token set.
- [ ] The sidebar is rendered from GET /api/kernel/modules (not hardcoded); the Chat module appears automatically as a glossy aqua nav bubble with a Motion layoutId active pill.
- [ ] GET /api/kernel/capabilities reports Ollama up/down and the offline flag; flipping the offline kill-switch causes the httpx client to refuse any non-loopback request (verified by attempting a remote provider call).
- [ ] DevTools Paint flashing shows backdrop-filter repaints confined to chrome (sidebar/topbar), with no blur inside the scrolling chat list, and <=4 live blurred surfaces at any time.
- [ ] The app is installable as a PWA and its shell loads with no network once installed; prefers-reduced-motion and data-perf=lite both degrade cleanly while staying >=60fps.
- [ ] All app state lives under %LOCALAPPDATA%\GILD (gild.db in WAL mode + future vectors/blobs); deleting that folder fully resets the app; the repo contains no runtime data.
- [ ] The Python environment is a uv-provisioned standalone CPython 3.12 (NOT the Windows Store build); a pytest with a mocked provider asserts the chat endpoint emits well-formed SSE token+done frames.

## Risks & mitigations
- **backdrop-filter-heavy glass tanks performance / mobile jank — the core aesthetic effect is the most expensive thing in CSS.** -> Glass is a single tuned <GlassPanel> primitive; hard-cap ~3-4 simultaneously-blurred surfaces (sidebar+topbar+modal); NO blur inside scroll lists (semi-opaque fill instead); animate only transform/opacity; contain:layout paint style + isolation on cards; data-perf=lite swaps blur for static frosted fill on weak/mobile devices; honor prefers-reduced-motion. Trivial on the 4080 SUPER; caps protect the PWA on phones.
- **SQLite write contention (database is locked) under concurrent agent + chat + cron writes.** -> WAL mode + busy_timeout=30000 + single-user reality makes this a non-issue for v1; serialize all writes through one async session/queue in the data layer (built in from the start); keep write txns short — never hold a txn across an LLM stream. SQLModel/SQLAlchemy makes a future Postgres swap mechanical if ever needed.
- **Broker-free design: a crash loses in-flight long jobs (deep research, batch pulls).** -> Persist Job state to SQLite at each step; on startup mark orphaned 'running' jobs 'interrupted' and offer resume; research steps checkpoint fetched sources before synthesis. Recovers Celery's durability benefit without the operational cost. ARQ+Memurai remain a documented config-flag seam only if multi-user ever arrives.
- **Windows install landmines: Store-Python venv quirks, onnxruntime/ChromaDB-hnswlib build failures, no uvloop, long paths, OneDrive corruption.** -> uv provisions standalone CPython 3.12 (not the WindowsApps Store build); LanceDB (clean Rust/PyArrow wheels) is the default vector store, not ChromaDB; pin onnxruntime CPU (never -gpu); never add uvloop (POSIX-only); enable LongPathsEnabled + sharded blob paths; RELOCATE repo to C:\dev\GILD off OneDrive (verified OneDrive present).
- **WDDM silent VRAM spillover on the 16 GB card — a naive fit check says a model fits, runs, and crawls 5-20x slower instead of OOMing.** -> Cookbook uses MEASURED idle reserve (nvidia-smi memory.used, ~2.8 GiB) not a guess + a 512 MiB safety margin -> effective budget ~13.0 GiB; pass explicit num_gpu/-ngl for hybrid; recommend OLLAMA_FLASH_ATTENTION=1 + q8_0 KV for borderline models; the fit scorer green/amber/reds honestly.
- **vLLM expectation gap on native Windows (FP8/AWQ are Linux/vLLM-side advantages the 4080's hardware FP8 can't reach via Ollama/llama.cpp).** -> Set expectations explicitly: local high-throughput serving on Windows is Ollama + llama.cpp (GGUF). vLLM is supported only as a remote OpenAI-compatible endpoint in WSL2 — and because serving is abstracted behind ModelProvider, this is a documentation/config matter, never an architecture risk or a blocker for the Windows build.
- **One big FastAPI process drifts into a junk-drawer monolith as modules accrue.** -> Enforced self-registering module contract (router/models/service/jobs/tools + manifest); core NEVER imports a module (importlib loader); cross-module talk ONLY via shared registries + the in-process event bus + DB; an import-linter rule forbids cross-module internal imports; the contract is internal+versioned with a conformance test until ~5 modules harden it.
- **Agent shell/file tools running on the user's real machine — destructive commands, path traversal, prompt injection from web/MCP content.** -> shell.run uses create_subprocess_exec (no shell, no cmd /c string) + executable allowlist + arg-deny + cwd jail + Win32 Job Object KILL_ON_JOB_CLOSE (reliable kill-tree) + scrubbed env. fs.* jail rejects drive/UNC/reparse-points (junction jailbreak). A permission gate (allow/ask/deny) surfaces dangerous calls; defaults gate fs.write/shell.run and deny MCP-deletes; output is secret-redacted; fetched content wrapped as untrusted-data-not-instructions; even a compromised model can't escalate past the allowlist.
- **Reliable tool-calling from small local models (e.g. llama3.2:3b) is shaky — naive parsers assume strong models.** -> Three auto-detected, per-model-cached tiers: A native /api/chat tools=[...]; B JSON-schema structured output with a single tool-envelope using an enum of tool names (what makes small models reliable); C prompted-JSON + tolerant fenced-block extraction with corrective-retry. Tool errors returned as data so the model self-corrects; UI badges tool-capable models (from Cookbook) so users self-select.
- **Static-export frontend loses SSR/RSC and Next Route Handlers.** -> Intentional: a single-user local SPA needs no SEO/SSR, and putting logic in Next Route Handlers would split the app's brain and add a Node buffering hop that breaks streaming. All logic lives in FastAPI; the browser streams directly from it. If a feature ever truly needs SSR, Next can run as a sidecar on :3000 behind the same proxy — not anticipated.
