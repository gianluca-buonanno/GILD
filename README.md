# GILD — Generative Intelligence, Locally Deployed

A self-hosted, **local-first, privacy-first** AI workspace. Your models, your data, your hardware —
no cloud fees, no data leaving your machine. Think ChatGPT/Claude's UX, self-hosted, with a bright
**Frutiger Aero / liquid-glass** interface.

> Status: **All 5 phases complete.** Chat · Cookbook (model fit + pull) · Memory (hybrid recall) ·
> Agent (tools + approve-each) · MCP · Skills · Documents (versioned AI edits) · Compare (blind N-way) ·
> Notes (reminders) · Tasks (scheduled AI) · Deep Research (cited) · privacy network toggle. See `docs/PHASE*.md`.

## What's here

| Area | Tech |
|---|---|
| Frontend | Next.js 15 (App Router, React 19, TS), Tailwind v4, Motion v12, static export |
| Backend | FastAPI + Uvicorn, async, Pydantic v2 |
| Data | SQLite (WAL) via SQLModel; LanceDB + FTS5 arrive in Phase 3 |
| Models | Ollama (native provider) first; OpenAI-compatible covers the rest |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design, [ROADMAP.md](ROADMAP.md) for the phase plan,
and [docs/PHASE1.md](docs/PHASE1.md) for the Phase 1 task list and acceptance criteria.

## Quick start (Windows)

```powershell
# One-time setup (provisions a clean Python 3.12 via uv, installs deps)
./tasks.ps1 setup

# Dev (FastAPI :8000 + Next dev :3000, hot reload)
./tasks.ps1 dev

# Production-style run (single process serving UI + API on :8000)
./tasks.ps1 build
./tasks.ps1 run     # then open http://127.0.0.1:8000
```

Requires: Node.js LTS, Ollama (running), uv, and a pulled model (`ollama pull llama3.2:3b`).
All app data lives under `%LOCALAPPDATA%\GILD` — delete that folder to fully reset.
