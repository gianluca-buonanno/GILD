# GILD — ROADMAP.md

The user's demo-driven phasing is sound and kept. Refinements (all judge-endorsed): pull four cheap-but-load-bearing spines into Phase 1 — the **provider abstraction**, the **job/SSE-event pattern**, the **capabilities + offline-kill-switch** contract, and the **PWA offline shell** — because retrofitting any of them later is painful and they define the product's local-first identity.

---

## Phase 1 — The Shell (gorgeous, usable, fast)

**Delivers:** A beautiful bright-aqua Frutiger Aero app shell with a modular glossy sidebar, a streaming Ollama chat that feels instant, dark liquid-glass toggle from the same tokens, and an installable PWA — all on one FastAPI process + Next static export + Ollama.

**Includes the four forward-pulled spines:** `ModelProvider` protocol (Ollama only, but abstracted), the `POST→job_id→/jobs/{id}/stream` SSE pattern + typed event union, `/api/kernel/capabilities` + httpx offline kill-switch, and the Serwist PWA offline shell. The sidebar renders from the module registry; the design-token system + `<GlassPanel>` primitive + rAF token coalescing land here.

**Exit criteria:**
- `npm run build` static export served by FastAPI on one port; `http://127.0.0.1:8000` loads the aqua shell with no FOUC in either theme.
- Type a message → Ollama tokens stream end-to-end (browser `fetch`/`ReadableStream` ← FastAPI SSE ← Ollama `/api/chat`) into a glass chat bubble at locked 60fps; Stop button cancels and frees the KV cache.
- Theme toggle re-skins everything via `data-theme` with zero component changes.
- Installable as a PWA; app shell loads offline.
- ≤4 live `backdrop-filter` layers; scroll list non-blurred (verified via Paint flashing).

---

## Phase 2 — Model Management / Cookbook (the wow demo)

**Delivers:** Scan the real rig (VRAM/RAM/CPU), a fit-scored model grid badged `Fits / Hybrid / CPU / Won't run` calibrated to ~13 GiB effective budget, one-click pull with live SSE progress, llama.cpp secondary serve path. Pure `sizing.py`/`fit.py` (unit-tested) + `hardware.py`/`serving/*` (IO).

**Exit criteria:**
- `/api/m/cookbook/scan` returns the live profile (RTX 4080 SUPER, 16376 MiB, 16C/32T, ~127 GiB); spec cards render.
- The grid live-reclassifies as the context slider moves; recommendations match the calibrated picks (qwen2.5-14b-q4 = full GPU, qwen2.5-32b-q4 = hybrid, llama3.3-70b = CPU/batch).
- One-click pull streams progress and the model appears in the chat picker; WDDM spillover avoided via measured reserve + margin + explicit `num_gpu` for hybrid.

---

## Phase 3 — Memory + Agent

**Delivers:** LanceDB + fastembed + FTS5 hybrid memory (RRF), persistent conversation memory with auto-distillation + import/export, a bounded ReAct agent with 3-tier tool-calling, the core sandboxed toolset (web/fs/shell/memory/task.spawn), an MCP client adapter, and skills.

**Exit criteria:**
- Agent searches the web, reads/writes workspace-jailed files, runs an allowlisted shell command (kill-tree verified via Job Object), and remembers across sessions.
- Hybrid recall returns fused vector+keyword hits; memory exports/imports as portable JSON.
- An external MCP server's tools appear namespaced in the unified tool list and respect the permission gate.
- Dangerous tools always gated regardless of model intent.

---

## Phase 4 — Documents + Compare

**Delivers:** Multi-tab CodeMirror editor (markdown/HTML/CSV, syntax highlight) with versioned AI diff/suggest (human writes, AI assists); blind N-way model comparison + synthesis (N independent SSE streams, reusing the provider abstraction for free).

**Exit criteria:**
- Edit a doc; AI suggestion produces a reviewable, undoable versioned diff.
- Compare fans out to N small co-resident models, streams all columns simultaneously, supports blind reveal + winner pick; one model failing doesn't touch the others.

---

## Phase 5 — Notes, Tasks, Research (productivity layer)

**Delivers:** Quick notes with reminders, todo list, cron-style scheduled agent tasks (APScheduler; ntfy/browser/email channels), and a multi-step Deep Research runner (resumable job, streaming "reading source N/M" steps, synthesized cited visual report) reusing the agent loop + `task.spawn` + memory.

**Exit criteria:**
- A reminder fires through a chosen channel; a cron job runs an agent action on schedule.
- A research run gathers/reads/synthesizes sources into a cited report; closing and reopening the tab reconnects to the live stream; a crash mid-run resumes from the last checkpoint.

---

## Later (same chassis, no new infra)

`email` (IMAP/SMTP triage + reply drafts, CalDAV-aware), `calendar` (local-first + CalDAV sync, .ics import/export), image editor, theme editor, file uploads (vision + PDF), presets — each a drop-in module on the contract. Power-user options behind config flags: VRAM budget allocator + CPU-inference second tier, optional ARQ+Memurai broker, optional Tauri tray wrapper, optional vLLM-in-WSL provider.
