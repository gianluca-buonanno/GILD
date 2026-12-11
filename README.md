<div align="center">

# GILD

### Generative Intelligence, Locally Deployed

**A self-hosted AI workspace that runs entirely on your own hardware.**
Chat, agents, retrieval, document intelligence, voice, and vision — no API keys, no subscription,
no data leaving the machine.

[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Tests](https://img.shields.io/badge/tests-65%20passing-success)](#development)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

</div>

---

## Overview

Cloud AI assistants are excellent and relentlessly expensive, and every prompt you type is someone
else's training data. GILD is the other end of that trade: a desktop application that puts a
full-featured AI workspace on top of **local models** — Ollama, llama.cpp, or anything that speaks
the OpenAI API — with privacy enforced as a *mechanism* rather than a promise.

It is not a chat wrapper. GILD is a modular application platform: a FastAPI kernel that discovers
self-registering feature modules at boot, a provider abstraction that makes every model backend
interchangeable, embedded vector + full-text search for retrieval, a sandboxed tool-calling agent
with human approval gates, and an outbound-traffic firewall that can refuse to let a single packet
leave the host.

**Everything runs in one process.** No Docker, no Postgres, no Redis, no message broker, no vector
database server. You launch one thing and open one URL.

---

## Capabilities

### Chat

Token-by-token streaming from local models over SSE, with end-to-end cancellation that frees the
model's KV cache the moment you hit stop. Multi-session history, savable personas/system prompts,
and file attachments scoped to a conversation. Three additional modes live in the same surface:

- **Compare** — fan out one prompt to N models, stream every column simultaneously, reveal blind
  and pick a winner. One model failing never disturbs the others.
- **Deep Research** — a multi-step runner that plans queries, searches, reads sources, and
  synthesizes a **cited** report. Steps are persisted, so closing the tab and reopening it
  reconnects to the live run, and a crash mid-run resumes from the last checkpoint.
- **Screen Sage** — capture a region of your screen and ask a local vision model about it.

### Agent

A bounded ReAct loop with three-tier tool calling (native function calling → JSON mode → prompted
fallback), so it works even with small models that have no tool support at all. The built-in toolset
spans web search/fetch, filesystem read/write/list, shell execution, memory read/write, workspace
retrieval, and skills. **Dangerous tools are gated by human approval regardless of what the model
intends** — approval is the security boundary. Every run streams its reasoning, tool calls, and
results live, can be steered mid-flight or cancelled, and can be scheduled as a recurring job.

### Workspace

A unified document surface: author markdown/HTML/CSV in a CodeMirror editor, or ingest your own
files — PDF, DOCX, XLSX, PPTX, RTF, EPUB, ODT, images (with OCR) — into one searchable index.
AI edits are **versioned and reviewable**: suggest, transform, or summarize produces a diff you
approve or revert, so the human always holds the pen. Ask questions across the whole corpus and get
answers with citations back to the source, and explore how documents relate as a knowledge graph.

### Memory

Hybrid retrieval that fuses **LanceDB** vector search with **SQLite FTS5** keyword search via
Reciprocal Rank Fusion — semantically similar *and* exact-term hits, ranked together. Memories can
be pinned, auto-distilled from conversations, and exported/imported as portable JSON. The agent
reads and writes it through tools, so context survives across sessions.

### Cookbook

The model-management layer that answers "will this actually run on my GPU?" It probes real hardware
(`nvidia-smi` with a `pynvml` fallback, `psutil`, CIM for the CPU name), then scores every model in
a curated catalog against a measured VRAM budget using GQA-aware sizing:

```
footprint = weights(params × bytes-per-weight[quant])
          + kv_cache(layers, kv_hidden, context, kv_quant)
          + overhead(600 MiB + 6%)
```

Each model is badged **Fits GPU / Hybrid / CPU-only / Won't run**, the grid re-classifies live as
you drag the context-length slider, and hybrid picks get an explicit layer-offload count — which is
what prevents Windows' WDDM driver from *silently* spilling VRAM into system RAM and running 5–20×
slower with no error message. One click pulls a model with streamed progress.

### Voice

Fully on-device speech: **faster-whisper** powers push-to-talk dictation on every text input, plus a
meeting-capture mode that transcribes a session and files the notes into the Workspace. Responses
can be read back through browser TTS.

### Privacy and security

- **Offline kill-switch** — one toggle makes the single shared `httpx` transport refuse *any*
  non-loopback request. Local model traffic keeps working; nothing else leaves the machine. The
  state is authoritative on the server and survives restarts, so the client cannot bypass it.
- **On-device egress firewall** — PII detectors (email, phone, card numbers validated by Luhn, IPs,
  custom terms) scan outbound request bodies at that same choke point and redact or block before
  transmission. Local traffic is never inspected or altered. The audit log records counts and
  destination hosts only, never the matched content.
- **Capability-driven UI** — `/api/kernel/capabilities` reports which providers are actually live,
  and the frontend renders affordances from it, so an offline install simply never shows
  network-dependent UI.
- **Uploaded files cannot execute** — only known-safe media types render inline; everything else is
  forced to download, behind `nosniff` and a sandbox CSP.
- Binds to `127.0.0.1` only. All state lives in one portable folder you can delete.

### Interface

A themeable **Frutiger Aero / liquid-glass** UI driven entirely by CSS custom properties: 22
built-in themes (plus accent variants, animated shader backdrops, and a live theme editor with a
WCAG contrast report) and *zero* per-theme component code. Performance is enforced rather than hoped
for — a hard budget on simultaneous `backdrop-filter` layers, compositor-only animations, and
`requestAnimationFrame` token coalescing into a memoized leaf component, so a 4,000-token answer
never re-renders the chat list. Installable as a PWA with an offline shell; ships as a native
Electron desktop app.

---

## Architecture

```
                 ┌──────────────────────────────────────────────────────────┐
  Browser  ──────┤  http://127.0.0.1:8000                                   │
  / PWA          │                                                          │
  / Electron     │   FastAPI (Uvicorn, single async process)                 │
                 │   ├─ /api/kernel/*     registry · capabilities · network │
                 │   ├─ /api/m/<module>/* self-registering module routers   │
                 │   ├─ /api/jobs/{id}/stream   uniform SSE job contract    │
                 │   ├─ /                 static Next.js export (run mode)  │
                 │   ├─ SQLModel → SQLite (WAL) + FTS5                      │
                 │   ├─ LanceDB (embedded vectors) + fastembed (ONNX CPU)   │
                 │   ├─ APScheduler (reminders · cron tasks · research)     │
                 │   ├─ in-process asyncio event bus                        │
                 │   └─ ONE httpx transport ── offline kill-switch + PII    │
                 │                             redaction enforced here      │
                 └───────────────────────────┬──────────────────────────────┘
                                             │ HTTP (loopback only)
                                             ▼
                              Ollama :11434 · llama.cpp :8080 · any
                              OpenAI-compatible endpoint
```

Five decisions carry the design:

**1. Modules, not a monolith.** Each feature is a self-contained package exporting a
`ModuleManifest` (router, nav entry, agent tools, startup hook, dependencies). A loader
`importlib`-scans them at boot and topologically sorts by declared requirements; the sidebar renders
from the resulting registry. Core never imports a module and modules never import each other — they
cooperate through shared registries and an event bus. A broken module logs a warning instead of
taking down the app, and adding a feature means adding a directory.

**2. One `ModelProvider` protocol.** `list_models · chat_stream · embed · pull · capabilities`. A
native Ollama provider gets low latency and rich pull progress; one `OpenAICompatProvider` covers
llama.cpp, vLLM, LM Studio, OpenRouter, and OpenAI. Chat, Agent, Compare, and Research only ever see
the interface, so adding a backend is a TOML entry rather than a code change.

**3. SSE over `fetch` + `ReadableStream`, not WebSockets.** Token flow is one-directional and
requests POST large message arrays, which rules out `EventSource`. Backpressure is pull-based all
the way down: a slow client throttles Uvicorn, which throttles the async generator, which throttles
the model. Every long operation follows one contract — `POST` returns a `job_id`, the client
subscribes to `/api/jobs/{id}/stream` — so chat, model pulls, agent runs, and research share a
single progress primitive and one typed event union generated from Pydantic.

**4. Zero infrastructure.** SQLite (WAL), LanceDB, FTS5, and APScheduler all run *inside* the
FastAPI process. A privacy-first local app has to be one-command-and-go, and "start Postgres first"
is the opposite of that. The job interface stays abstracted so a broker could be swapped in later,
but nothing requires one.

**5. Pure core, I/O at the edges.** Model sizing, fit scoring, PII detection, and rank fusion are
pure synchronous functions with no I/O, which is what makes them unit-testable; hardware probing and
HTTP live in separate modules behind them.

Full design rationale: **[ARCHITECTURE.md](ARCHITECTURE.md)** · phase plan:
**[ROADMAP.md](ROADMAP.md)** · per-phase delivery notes with acceptance criteria: **[docs/](docs/)**

---

## Tech stack

| Layer | Technology |
|---|---|
| **Frontend** | Next.js 15 (App Router, static export), React 19, TypeScript (strict), Tailwind CSS v4, Motion v12, TanStack Query v5, Zustand, CodeMirror 6 |
| **Backend** | Python 3.12, FastAPI, Uvicorn, Pydantic v2, SQLModel, async throughout |
| **Data** | SQLite (WAL) + FTS5, LanceDB (embedded vectors), fastembed (ONNX CPU embeddings) |
| **Models** | Ollama (native provider), any OpenAI-compatible endpoint, faster-whisper (STT), local VLMs (vision/OCR) |
| **Scheduling** | APScheduler (in-process, SQLAlchemy jobstore) |
| **Integrations** | MCP (Model Context Protocol) client — external tools appear namespaced in the unified tool list and respect the same approval gate |
| **Desktop** | Electron shell + PyInstaller-frozen backend sidecar → NSIS installer |
| **Tooling** | uv, Ruff, pytest, PWA via Serwist |

---

## Getting started

### Prerequisites

| | |
|---|---|
| **[Ollama](https://ollama.com/download)** | running, with at least one model pulled |
| **[Node.js](https://nodejs.org/)** | LTS (18+) |
| **[uv](https://docs.astral.sh/uv/getting-started/installation/)** | provisions an isolated Python 3.12 for you |
| **OS** | Windows 11 is the tested target; the stack itself is cross-platform (see [platform notes](#platform-notes)) |

```powershell
winget install Ollama.Ollama
winget install OpenJS.NodeJS.LTS
winget install astral-sh.uv
ollama pull qwen2.5:7b-instruct      # or llama3.2:3b on a smaller GPU
```

### Install and run

```powershell
git clone https://github.com/gianluca-buonanno/GILD.git
cd GILD

./tasks.ps1 setup      # provisions Python 3.12, installs backend + frontend deps
./tasks.ps1 build      # builds the Next.js static export into the backend
./tasks.ps1 run        # serves UI + API on http://127.0.0.1:8000
```

One process, one URL. All application data is written to `%LOCALAPPDATA%\GILD`; deleting that folder
is a complete reset.

### Development mode

```powershell
./tasks.ps1 dev        # FastAPI :8000 (--reload) + Next dev :3000 (HMR), separate windows
```

The browser talks to FastAPI on `:8000` directly — token streams are never routed through the Next
dev server, which would buffer them.

### Native desktop app

```powershell
./tasks.ps1 desktop    # run the Electron shell against the local backend
./tasks.ps1 freeze     # PyInstaller → a standalone backend, no Python required
./tasks.ps1 dist       # electron-builder → desktop/dist-installer/GILD-Setup-<ver>.exe
```

The Electron shell spawns the backend as a sidecar, prefers the frozen binary when present, and
shows a splash screen until the API reports healthy.

### All tasks

| Command | Does |
|---|---|
| `./tasks.ps1 setup` | Provision Python 3.12 + install all dependencies |
| `./tasks.ps1 dev` | Backend (reload) + frontend (HMR) |
| `./tasks.ps1 backend` / `frontend` | Run one half only |
| `./tasks.ps1 build` | Static export → `backend/gild/static/` |
| `./tasks.ps1 run` | Production-style single-process run |
| `./tasks.ps1 desktop` / `freeze` / `dist` | Electron shell / frozen backend / installer |
| `./tasks.ps1 test` | `pytest` |
| `./tasks.ps1 lint` | `ruff check` + `tsc --noEmit` |

---

## Project layout

```
backend/
  gild/
    kernel/            module loader, registry, capabilities, activity
    providers/         ModelProvider protocol · Ollama · OpenAI-compatible
    tools/             agent toolset (web · fs · shell · builtins)
    vector/            LanceDB store · FTS5 · RRF hybrid fusion · recall
    streaming/         SSE framing + typed event union
    db/                engine, migrations, settings
    mcp/               Model Context Protocol client adapter
    net.py             the single outbound transport + offline kill-switch
    redact.py          on-device PII detection and redaction
    modules/           13 self-registering feature modules
      agent/ chat/ compare/ cookbook/ documents/ home/ memory/
      research/ skills/ system/ tasks/ vision/ voice/
  tests/               65 tests
frontend/
  app/                 Next.js App Router shell + design tokens
  components/          glass primitives · per-module panels · theme engine
  lib/                 API client · streaming hooks · theme math · voice
  store/               Zustand stores (chat · theme · ui · prefs · voice)
desktop/               Electron main + preload + electron-builder config
config/                providers.toml · mcp.json  (secrets stay out of git)
docs/                  PHASE1–5 delivery notes with acceptance criteria
```

Each module is `router.py` (HTTP) + `models.py` (SQLModel) + `service.py` (logic) + optional
`tools.py` (agent tools), with its `MANIFEST` exported from `__init__.py`.

---

## Development

```powershell
./tasks.ps1 test       # 65 passed
./tasks.ps1 lint       # ruff + tsc --noEmit, both clean
```

Tests cover the pure cores directly (model sizing and fit classification, RRF rank fusion, PII
detection, the offline guard) and exercise the HTTP surface through FastAPI's `TestClient` — SSE
streaming, agent tool dispatch and approval gating, prompted tool-calling fallback, document
versioning, attachment scoping, research resume-after-crash, and scheduled tasks.

### Platform notes

Windows 11 is the developed-and-tested target, and several choices exist specifically because of it:
`nvidia-smi` is parsed as CSV rather than its ASCII table (and spawned with `CREATE_NO_WINDOW` so no
console flashes); the asyncio **Proactor** loop is kept because the agent's shell tool needs
subprocess support; `uvloop` is deliberately absent since it is POSIX-only; `127.0.0.1` is used
instead of `localhost` to dodge an IPv6 resolution stall; and the VRAM budget carries a measured
reserve plus margin because WDDM spills silently instead of raising OOM.

The Python and Node stacks are themselves cross-platform. Porting means translating `tasks.ps1` into
a shell script and adding non-NVIDIA branches to the hardware probe.

---

## Status

All five planned phases are complete and verified: the app shell and streaming chat; the Cookbook;
hybrid memory and the sandboxed agent (plus MCP and skills); the document workspace and blind model
comparison; and the productivity layer of reminders, scheduled AI tasks, and Deep Research.
Per-phase acceptance criteria and known gaps are recorded in [docs/](docs/).

Candidate next steps, all drop-in on the existing module contract: email triage (IMAP/SMTP),
calendar with CalDAV sync, an image editor, a VRAM budget allocator that evicts resident models, and
a CPU-inference second tier that uses system RAM for low-priority background work so the GPU stays
dedicated to interactive latency.

## License

[MIT](LICENSE)
