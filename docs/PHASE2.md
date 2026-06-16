# GILD — Phase 2 (Cookbook)

**Delivered:** scan the real rig (VRAM/RAM/CPU), a fit-scored model grid badged **Fits / Hybrid / CPU / Won't run**
calibrated to a ~13 GiB effective budget, a **context-length slider** that live-reclassifies, **one-click pull** with live
SSE progress, and a **Cookbook → Chat** handoff (model picker + "Use in Chat"). The pure `sizing.py` / `fit.py` layers are
unit-tested; `hardware.py` and the serving calls are the only I/O.

This document reflects the implementation after the Phase 2 audit (16 gaps found; G1–G12, G14 fixed; G13/G16 deferred —
see _Known gaps_).

---

## Scope decisions

| Area | Decision |
|---|---|
| Module shape | `gild/modules/cookbook/backend/` with 4 separated layers: `hardware.py` (I/O probe), `sizing.py` (pure), `fit.py` (pure), `catalog.py` (+ `data/catalog.json`), wired by `service.py` / `router.py` |
| Hardware probe | `nvidia-smi` CSV (`--format=csv,noheader,nounits`, `CREATE_NO_WINDOW`) → `pynvml` fallback; `psutil` for CPU/RAM; `winreg` for the CPU name (`wmic` is removed on Win11) |
| Sizing | `footprint = weights(params × bits-per-weight[quant]) + GQA KV-cache(layers, kv_heads, head_dim, ctx) + overhead(600 MiB + 6%)` |
| Effective GPU budget | `min(vram_free, vram_total − idle_reserve(2.8 GiB)) − margin(512 MiB)` ≈ 13.0 GiB on a 16 GB card (avoids WDDM silent spillover and clean-boot over-optimism) |
| Classification | `fits_gpu` if total ≤ budget; else `hybrid_offload` if a useful layer fraction (≥ 25%) fits and total ≤ RAM+budget; else `cpu_only` if total ≤ RAM; else `wont_run` |
| Catalog | curated `catalog.json` scored live **and merged with installed `ollama list`** — installed-but-uncurated models surface in an "Installed (not in catalog)" section |
| Pull | `OllamaProvider.pull/delete/show`; `POST /pull` streams SSE `progress`/`done`/`error` frames |
| Serving hybrids | the Cookbook-computed `gpu_layers` is passed to Ollama as `num_gpu` (+ `num_ctx`) when a hybrid model is selected for chat, so the fit math is enforced, not just displayed |

---

## What was built (key files)

**Backend** — `backend/gild/modules/cookbook/backend/`
- `hardware.py` — GPU/CPU/RAM probe (nvidia-smi → pynvml fallback, psutil, winreg).
- `sizing.py` — pure footprint math; `bpw_for`, `weights_bytes`, `kv_cache_bytes`, `footprint(model, ctx)`.
- `fit.py` — pure `evaluate(model, hw, ctx)`; `effective_budget_mib`; classification + 0-100 score + `gpu_layers`.
- `catalog.py` — `load_catalog()` + `evaluate(hw, installed, ctx)` returning `{models, extras}`.
- `data/catalog.json` — 10 curated models with arch metadata (params, layers, kv_heads, head_dim) + roles.
- `service.py` — probes off the event loop (`run_in_threadpool`), gathers installed set, evaluates.
- `router.py` — `GET /hardware`, `GET /scan` (E1 alias), `GET /catalog?ctx=`, `POST /pull` (SSE), `POST /delete`.
- `backend/gild/providers/ollama.py` — added `pull()` (SSE), `delete_model()`, `show()`.
- `backend/tests/test_sizing_fit.py` — locks the calibrated picks + budget + ctx scaling + catalog merge.

**Frontend**
- `components/cookbook/CookbookPanel.tsx` — hardware strip, fit-badged grid, **context slider**, pull progress (determinate + indeterminate), **Use in Chat**, extras section, a11y (`role=progressbar`, slider label).
- `components/cookbook/usePull.ts` — one-click pull hook (SSE progress keyed by model id).
- `components/chat/ModelPicker.tsx` — installed-model dropdown in the chat header.
- `lib/useChatModel.ts` — resolves the active model from the persisted choice + installed models; derives `num_gpu`/`num_ctx` for hybrids.
- `store/ui.ts` — adds `selectedModel` (persisted) + `activeView` view-switching.
- `components/workspace/Workspace.tsx` — renders the active module panel (Chat ↔ Cookbook).

---

## How fit scoring works

1. **Weights** = `params × 1e9 × bpw(quant) / 8` (e.g. Q4_K_M ≈ 4.83 bits/weight).
2. **KV cache** (GQA-aware) = `2 × layers × ctx × (kv_heads × head_dim) × 2 bytes` — the only context-dependent term, which is what makes the slider meaningful.
3. **Overhead** = `600 MiB + 6%` of weights (CUDA context + activations).
4. **Budget** = `min(free, total − 2.8 GiB) − 512 MiB`.
5. Classify against budget (and RAM for offload), compute `gpu_layers` for hybrids, and a score blending model quality with headroom.

Calibrated picks on the RTX 4080 SUPER (verified live + in tests): `qwen2.5:14b` → **Fits on GPU** (~10.9 GB); `qwen2.5:32b` → **Hybrid** (~31/64 layers); `llama3.3:70b` → **CPU only**.

---

## API endpoints (`/api/m/cookbook`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/scan` | live hardware profile (E1 alias of `/hardware`) |
| GET | `/hardware` | live hardware profile |
| GET | `/catalog?ctx=<tokens>` | `{hardware, models, extras}` scored at the given context length |
| POST | `/pull` `{model}` | SSE stream: `progress` → `done` / `error` |
| POST | `/delete` `{model}` | remove an installed model |

---

## Acceptance criteria

- [x] **E1** — `/api/m/cookbook/scan` (and `/hardware`) returns the live profile (RTX 4080 SUPER, 16376 MiB, 16C/32T, ~127 GiB); spec cards render.
- [x] **E2** — the grid **live-reclassifies as the context slider moves**; calibrated picks match (14b = full GPU, 32b = hybrid, 70b = CPU/batch). Locked by `test_sizing_fit.py`.
- [x] **E3** — one-click pull streams progress, the model **appears in the chat picker** ("Use in Chat" jumps straight to it), and hybrid serving passes explicit `num_gpu`; WDDM spillover mitigated via measured-reserve budget + margin.
- [x] Catalog merges installed-but-uncurated models (ARCH 4.3).
- [x] Pure `sizing.py`/`fit.py` are unit-tested (`9 passed`).

---

## Known gaps / deferred

- **G13 — llama.cpp secondary serve path (deferred):** the `OpenAICompatProvider` already speaks llama.cpp's API (add it via `config/providers.toml`), but there is no Cookbook UI to *launch* a `llama-server` with a chosen `-ngl`. Ollama-first covers the Phase 2 "wow"; revisit when GGUF/quant control beyond Ollama is needed.
- **`num_gpu` enforcement** is driven by the frontend passing serve options derived from the Cookbook fit; a chat started by hitting the API directly (no picker) won't get `num_gpu`. A future refactor could move sizing/fit into a shared serving layer the chat module consults.
- **G16 — probe robustness (minor):** `nvidia-smi` CSV is split on `,` (fine for the fixed query) and the CPU name is `winreg`-only on Windows. Acceptable on this box; harden if going cross-platform.
- **ModelPicker** is a native `<select>` (accessible, functional); a custom glass dropdown is a later polish.
