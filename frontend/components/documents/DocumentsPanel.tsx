"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Documents as DocsIcon, Library as LibraryIcon, Plus, Research as SearchIcon, Sparkles } from "@/components/icons";
import { SelectionRemember } from "@/components/memory/SelectionRemember";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import type { AskSource } from "@/lib/streaming/useDocAsk";

import { DocAsk } from "./DocAsk";
import { DocEditor } from "./DocEditor";

type DocMeta = { id: string; title: string; kind: string; updated_at: string };
type Source = {
  id: string;
  name: string;
  path: string;
  kind: string;
  status: string;
  file_count: number;
  chunk_count: number;
  note: string;
};
type SearchHit = {
  chunk_id: string;
  origin: string;
  ref_id: string;
  title: string;
  path: string;
  ordinal: number;
  snippet: string;
};
type View =
  | { kind: "empty" }
  | { kind: "editor"; id: string }
  | { kind: "ask" }
  | { kind: "source"; id: string; title: string; path: string; excerpt?: string };

function OriginPill({ origin }: { origin: string }) {
  return (
    <span
      className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide"
      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
    >
      {origin === "authored" ? "doc" : "file"}
    </span>
  );
}

export function DocumentsPanel() {
  const qc = useQueryClient();
  const [view, setView] = useState<View>({ kind: "empty" });

  const { data: docs = [] } = useQuery({
    queryKey: ["documents"],
    queryFn: () => getJSON<DocMeta[]>("/api/m/documents/list"),
  });
  const { data: sources = [] } = useQuery({
    queryKey: ["doc-sources"],
    queryFn: () => getJSON<Source[]>("/api/m/documents/sources"),
    refetchInterval: (q) =>
      (q.state.data as Source[] | undefined)?.some((s) => s.status === "indexing") ? 1500 : false,
  });

  // ── search (hybrid, debounced) ──────────────────────────────────────────────
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const searchSeq = useRef(0);
  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const seq = ++searchSeq.current; // ignore responses for superseded queries
    const t = window.setTimeout(async () => {
      try {
        const hits = await getJSON<SearchHit[]>(`/api/m/documents/search?q=${encodeURIComponent(term)}&k=20`);
        if (seq === searchSeq.current) setResults(hits);
      } catch {
        if (seq === searchSeq.current) setResults([]);
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const openHit = (h: SearchHit) => {
    setQ("");
    if (h.origin === "authored") setView({ kind: "editor", id: h.ref_id });
    else setView({ kind: "source", id: h.ref_id, title: h.title, path: h.path, excerpt: h.snippet });
  };
  const jumpSource = (s: AskSource) => {
    if (s.origin === "authored") setView({ kind: "editor", id: s.ref_id });
    else setView({ kind: "source", id: s.ref_id, title: s.title, path: s.path, excerpt: s.excerpt });
  };

  // ── authored docs ───────────────────────────────────────────────────────────
  const newDoc = async () => {
    const d = await postJSON<{ id: string }>("/api/m/documents/create", { title: "Untitled", kind: "markdown", content: "" });
    qc.invalidateQueries({ queryKey: ["documents"] });
    setView({ kind: "editor", id: d.id });
  };

  // ── imported sources (upload + path) ────────────────────────────────────────
  const fileRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState("");
  const [uploading, setUploading] = useState(false);

  const upload = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length) return;
    setUploading(true);
    try {
      const fd = new FormData();
      arr.forEach((f) => fd.append("files", f));
      await fetch(`${API_BASE}/api/m/documents/sources/upload`, { method: "POST", body: fd });
      qc.invalidateQueries({ queryKey: ["doc-sources"] });
    } finally {
      setUploading(false);
    }
  };
  const addPath = async () => {
    const p = path.trim();
    if (!p) return;
    setPath("");
    await postJSON("/api/m/documents/sources/add", { path: p });
    qc.invalidateQueries({ queryKey: ["doc-sources"] });
  };
  const delSource = async (id: string) => {
    await postJSON("/api/m/documents/sources/delete", { id });
    qc.invalidateQueries({ queryKey: ["doc-sources"] });
    if (view.kind === "source" && view.id === id) setView({ kind: "empty" });
  };

  // ── drag & drop upload ──────────────────────────────────────────────────────
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const onDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };
  const onDragLeave = () => {
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  };
  const onDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (e.dataTransfer?.files?.length) upload(e.dataTransfer.files);
  };

  const activeId = view.kind === "editor" ? view.id : view.kind === "source" ? view.id : null;

  return (
    <GlassPanel
      className="relative flex h-full overflow-hidden"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* ── left rail ── */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--glass-stroke)]">
        <div className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-3">
          <DocsIcon className="text-accent" />
          <span className="text-sm font-semibold text-ink">Documents</span>
          <GlassButton
            onClick={() => setView({ kind: "ask" })}
            accent={view.kind === "ask"}
            className="ml-auto h-7 gap-1 px-2 text-[11px]"
            title="Ask your documents"
          >
            <Sparkles size={13} /> Ask
          </GlassButton>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Docs (authored) */}
          <div className="flex items-center justify-between px-3 pb-1 pt-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Docs</span>
            <IconButton onClick={newDoc} aria-label="New document">
              <Plus size={14} />
            </IconButton>
          </div>
          <div className="px-2">
            {docs.length === 0 && <p className="px-2 py-2 text-[11px] text-ink-soft">No documents yet.</p>}
            {docs.map((d) => (
              <button
                key={d.id}
                onClick={() => setView({ kind: "editor", id: d.id })}
                className="flex w-full items-center gap-1 rounded-xl px-2 py-1.5 text-left text-[13px] text-ink"
                style={activeId === d.id && view.kind === "editor" ? { background: "var(--accent-soft)" } : undefined}
              >
                <span className="min-w-0 flex-1 truncate">{d.title || "Untitled"}</span>
              </button>
            ))}
          </div>

          {/* Sources (imported) */}
          <div className="flex items-center gap-1.5 px-3 pb-1 pt-4">
            <LibraryIcon size={13} className="text-ink-soft" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Imported</span>
          </div>
          <div className="px-2">
            {sources.length === 0 && (
              <p className="px-2 py-2 text-[11px] text-ink-soft">Drop files here, or add a path below.</p>
            )}
            {sources.map((s) => (
              <div
                key={s.id}
                className="group flex items-center gap-1 rounded-xl px-2 py-1.5 text-[13px]"
                style={activeId === s.id && view.kind === "source" ? { background: "var(--accent-soft)" } : undefined}
              >
                <button
                  onClick={() => setView({ kind: "source", id: s.id, title: s.name || s.path, path: s.path })}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-ink">{s.name || s.path}</span>
                  <span className="block truncate text-[10px] text-ink-soft">
                    {s.status === "indexing"
                      ? "indexing…"
                      : s.status === "error"
                        ? s.note || "error"
                        : `${s.file_count} file${s.file_count === 1 ? "" : "s"} · ${s.chunk_count} chunks`}
                  </span>
                </button>
                <IconButton revealOnHover onClick={() => delSource(s.id)} aria-label="Remove source">
                  ✕
                </IconButton>
              </div>
            ))}
          </div>
        </div>

        {/* import controls */}
        <div className="border-t border-[var(--glass-stroke)] p-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) upload(e.target.files);
              e.target.value = "";
            }}
          />
          <GlassButton
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="mb-2 h-8 w-full justify-center gap-1.5 text-[12px]"
          >
            <Plus size={14} /> {uploading ? "Uploading…" : "Import files"}
          </GlassButton>
          <div className="tile flex items-center gap-1 p-1.5">
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addPath()}
              placeholder="…or paste a folder/file path"
              className="min-w-0 flex-1 bg-transparent px-2 py-1 text-[12px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            <GlassButton onClick={addPath} disabled={!path.trim()} className="h-7 px-2 text-[11px]">
              Add
            </GlassButton>
          </div>
        </div>
      </aside>

      {/* ── main area ── */}
      <div ref={mainRef} className="flex min-w-0 flex-1 flex-col">
        {/* toolbar: search + ask */}
        <div className="relative z-30 flex items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-2">
          <div className="tile relative z-30 flex flex-1 items-center gap-2 px-2.5 py-1.5">
            <SearchIcon size={15} className="text-ink-soft" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search everything — docs and imported files…"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            {q && (
              <button onClick={() => setQ("")} className="shrink-0 text-ink-soft hover:text-ink" aria-label="Clear search">
                ✕
              </button>
            )}
          </div>

          {q.trim() && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setQ("")} />
              <div
                className="absolute left-3 right-3 top-full z-30 mt-1 max-h-[60vh] overflow-y-auto rounded-2xl border border-[var(--glass-stroke)] p-1.5 shadow-[var(--shadow-soft)]"
                style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
              >
                {searching && results.length === 0 && (
                  <p className="px-2 py-3 text-center text-[12px] text-ink-soft">Searching…</p>
                )}
                {!searching && results.length === 0 && (
                  <p className="px-2 py-3 text-center text-[12px] text-ink-soft">No matches.</p>
                )}
                {results.map((h) => (
                  <button
                    key={h.chunk_id}
                    onClick={() => openHit(h)}
                    className="flex w-full flex-col gap-0.5 rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--accent-soft)]"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] text-ink">{h.title}</span>
                      <OriginPill origin={h.origin} />
                    </span>
                    <span className="line-clamp-2 text-[11px] text-ink-soft">{h.snippet}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* body */}
        {view.kind === "ask" ? (
          <DocAsk onJump={jumpSource} />
        ) : view.kind === "editor" ? (
          <DocEditor key={view.id} docId={view.id} onDeleted={() => setView({ kind: "empty" })} />
        ) : view.kind === "source" ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-2xl">
              <div className="flex items-center gap-2">
                <LibraryIcon className="text-accent" />
                <h2 className="truncate text-lg font-semibold text-ink">{view.title}</h2>
                <OriginPill origin="imported" />
              </div>
              {view.path && <p className="mt-1 break-all text-[12px] text-ink-soft">{view.path}</p>}
              <p className="mt-3 text-[13px] text-ink-soft">
                This is an imported file — read-only and searchable. Ask a question and it can be cited in answers.
              </p>
              {view.excerpt && (
                <div className="tile mt-4 p-4 text-[14px] leading-relaxed text-ink">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Matched excerpt</div>
                  {view.excerpt}
                </div>
              )}
            </div>
          </div>
        ) : (
          <EmptyState
            icon={DocsIcon}
            title="Your document workspace"
            subtitle="Create a doc, drop in files (PDF, text, code…), search across everything, or Ask a question and get cited answers — all local."
          />
        )}
        {(view.kind === "ask" || view.kind === "source") && (
          <SelectionRemember scopeRef={mainRef} source="documents" />
        )}
      </div>

      {/* drop overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-black/30 backdrop-blur-sm">
          <div
            className="rounded-3xl border-2 border-dashed px-10 py-8 text-center"
            style={{ borderColor: "var(--accent)", background: "var(--glass-fill-strong)" }}
          >
            <DocsIcon className="mx-auto text-accent" size={30} />
            <p className="mt-2 text-sm font-semibold text-ink">Drop files to import</p>
            <p className="text-[12px] text-ink-soft">PDF, text, markdown, code — indexed for search &amp; ask</p>
          </div>
        </div>
      )}
    </GlassPanel>
  );
}
