# GILD — Phase 4 (Documents + Compare)

**Delivered:** a CodeMirror **document editor** with autosave, an append-only **version history**, and
**AI suggest** (stream a revision → review side-by-side → Accept = new version, undoable via revert);
and a **blind N-way Compare** that fans the same prompt out to many models as independent streaming
columns, with reveal + winner pick. Compare reuses the existing provider + SSE plumbing for free.

---

## Scope decisions

| Area | Decision |
|---|---|
| Editor | **CodeMirror 6** via `@uiw/react-codemirror`; `@codemirror/lang-markdown` + `@codemirror/lang-html` (csv/text plain); lazy-loaded |
| Storage | SQLite: `documents` (content) + `document_versions` (append-only snapshots) — content lives with the DB for transactional backup |
| Versioning | every content change snapshots the PRIOR content; `revert` restores a version (and snapshots current first) → fully undoable |
| AI suggest | `POST /documents/suggest` streams a full revised document; the UI shows **Current │ Suggested** side-by-side; Accept saves it (new version) |
| Compare | **stateless** `POST /compare/stream` (one model); the frontend fans out N of them via `Promise.all` → N independent columns; one failing column never affects the others |
| Blind testing | columns are labelled **Model A/B/C** until you click **Reveal**; pick a winner anytime |

---

## What was built

**Backend**
- `gild/modules/documents/backend/`: `models.py` (`Document`, `DocumentVersion`), `service.py` (CRUD + version-on-edit + revert + `suggest_stream`), `router.py`.
- `gild/modules/compare/backend/`: `service.py` (`run_compare_stream`), `router.py`.

**Frontend**
- `components/documents/DocumentsPanel.tsx` — doc list + CodeMirror editor (autosave) + History (revert) + AI suggest review; `lib/streaming/useDocSuggest.ts`.
- `components/compare/ComparePanel.tsx` — model multi-select + blind columns + reveal + winner; `lib/streaming/useCompare.ts`.
- Both wired into the registry-driven sidebar + `Workspace` switch.

---

## API

`/api/m/documents/{list,create,get/{id},update,delete,versions/{id},revert,suggest}` · `/api/m/compare/stream`.

---

## Acceptance criteria (roadmap)

- [x] Edit a doc; an AI suggestion produces a **reviewable, undoable, versioned** diff. *(Suggest streams a revision shown as an **inline diff** with per-hunk accept/reject; Accept creates a new version; History → Revert undoes it. Verified: create → edit → version → revert restores prior content.)*
- [x] Compare fans out to N models, streams all columns **simultaneously**, supports **blind reveal + winner pick**, and **one model failing doesn't touch the others**. *(`Promise.all` per-model streams; per-column error isolation; A/B/C blind labels + Reveal + Pick.)*

---

## Known gaps / deferred

- ~~**Diff rendering** is side-by-side~~ **DONE (Step 2)** — AI suggestions now render as an **inline unified diff** via `@codemirror/merge` (`unifiedMergeView`) with per-hunk accept/reject; Accept saves the merged result. While streaming, a single read-only pane shows the revision being generated, then it switches to the inline diff. See `frontend/components/documents/DocumentsPanel.tsx`.
- **"Multi-tab"** is a document list + a single active editor (switchable); literal tab strips are a later nicety.
- **Compare synthesis** (auto-synthesize a best answer from the columns) and persisted compare runs are deferred.
- **`doc.*` agent tools** (let the agent read/write documents) are a natural future add via the module's `manifest.tools`.
