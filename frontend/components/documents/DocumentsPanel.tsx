"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { ControlDeck } from "@/components/shell/ControlDeck";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Bell, Documents as DocsIcon, Graph as GraphIcon, Library as LibraryIcon, Mic, Pin, Plus, Research as SearchIcon, Sparkles } from "@/components/icons";
import { SelectionRemember } from "@/components/memory/SelectionRemember";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { buildGraph, type DocLite, filterGraph, focusGraph, resolveTitle, type SourceLite } from "@/lib/documents/graph";
import type { AskSource } from "@/lib/streaming/useDocAsk";
import { useVoice } from "@/store/voice";

import { DocAsk } from "./DocAsk";
import { DocCapture } from "./DocCapture";
import { DocEditor } from "./DocEditor";
import { KnowledgeGraph } from "./KnowledgeGraph";

type DocMeta = {
  id: string;
  title: string;
  kind: string;
  updated_at: string;
  pinned?: boolean;
  remind_at?: string | null;
};
type GraphData = { docs: DocLite[]; sources: SourceLite[] };
type Source = {
  id: string;
  name: string;
  path: string;
  kind: string;
  status: string;
  file_count: number;
  chunk_count: number;
  note: string;
  blob_path: string;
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
  | { kind: "capture" }  // meeting/lecture capture — folded in from the old Voice tab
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

function FilterToggle({
  active,
  onClick,
  label,
  title,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[12px] disabled:opacity-40"
      style={active ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
    >
      {label}
    </button>
  );
}

export function DocumentsPanel() {
  const qc = useQueryClient();
  const [view, setView] = useState<View>({ kind: "empty" });
  const recording = useVoice((s) => s.recording); // rail badge when a capture is running elsewhere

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

  // Extracted text of the open imported source, so the reader shows the actual content — not just
  // "this is an imported file". Covers everything (PDF, docx, txt, code, OCR'd images, folders).
  const sourceId = view.kind === "source" ? view.id : null;
  const { data: sourceText, isLoading: sourceLoading } = useQuery({
    queryKey: ["source-text", sourceId],
    queryFn: () => getJSON<{ text: string }>(`/api/m/documents/sources/${sourceId}/text`),
    enabled: !!sourceId,
  });

  // Doc bodies + source titles for the [[wikilink]] knowledge graph and the editor's link features.
  const { data: graphData } = useQuery({
    queryKey: ["doc-graph"],
    queryFn: () => getJSON<GraphData>("/api/m/documents/graph"),
  });
  const allDocs = graphData?.docs ?? [];
  const allSources = graphData?.sources ?? [];

  // ── map (knowledge graph) view + Obsidian-style filters ─────────────────────
  const [mapOpen, setMapOpen] = useState(false);
  const [mapQuery, setMapQuery] = useState("");
  const [showFiles, setShowFiles] = useState(false);
  const [showGhosts, setShowGhosts] = useState(true);
  const [focus, setFocus] = useState(false);
  const activeDocId = view.kind === "editor" ? view.id : null;

  // Open an existing doc by title, or create it (used by [[wikilink]] navigation).
  const openDoc = (id: string) => {
    setMapOpen(false);
    setView({ kind: "editor", id });
  };
  const createDoc = async (title: string) => {
    const existing = resolveTitle(title, allDocs, allSources);
    if (existing?.kind === "source") {
      setView({ kind: "source", id: existing.id, title, path: "" });
      return;
    }
    if (existing) {
      openDoc(existing.id);
      return;
    }
    const d = await postJSON<{ id: string }>("/api/m/documents/create", { title, kind: "markdown", content: "" });
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
    openDoc(d.id);
  };

  const mapGraph = useMemo(() => {
    const master = buildGraph(allDocs, { sources: allSources, includeSources: showFiles });
    const focused = focus && activeDocId ? focusGraph(master, activeDocId, 2) : master;
    return filterGraph(focused, { query: mapQuery, showGhosts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, showFiles, focus, activeDocId, mapQuery, showGhosts]);

  const openNode = (id: string) => {
    if (id.startsWith("ghost:")) {
      const n = mapGraph.nodes.find((x) => x.id === id);
      if (n) void createDoc(n.title);
      return;
    }
    const src = allSources.find((s) => s.id === id);
    if (src) {
      setMapOpen(false);
      setView({ kind: "source", id, title: src.title, path: "" });
    } else openDoc(id);
  };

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
    setMapOpen(false);
    if (h.origin === "authored") setView({ kind: "editor", id: h.ref_id });
    else setView({ kind: "source", id: h.ref_id, title: h.title, path: h.path, excerpt: h.snippet });
  };
  const jumpSource = (s: AskSource) => {
    setMapOpen(false);
    if (s.origin === "authored") setView({ kind: "editor", id: s.ref_id });
    else setView({ kind: "source", id: s.ref_id, title: s.title, path: s.path, excerpt: s.excerpt });
  };

  // ── authored docs ───────────────────────────────────────────────────────────
  const newDoc = async () => {
    const d = await postJSON<{ id: string }>("/api/m/documents/create", { title: "Untitled", kind: "markdown", content: "" });
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
    setMapOpen(false);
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
          <span className="text-sm font-semibold text-ink">Workspace</span>
          <GlassButton
            onClick={() => {
              setMapOpen(false);
              setView({ kind: "ask" });
            }}
            accent={view.kind === "ask" && !mapOpen}
            className="ml-auto h-7 gap-1 px-2 text-[11px]"
            title="Ask your knowledge base"
          >
            <Sparkles size={13} /> Ask
          </GlassButton>
        </div>
        <div className="flex items-center gap-1.5 border-b border-[var(--glass-stroke)] px-3 py-2">
          <GlassButton
            onClick={() => {
              setMapOpen(false);
              setView({ kind: "capture" });
            }}
            accent={view.kind === "capture" && !mapOpen}
            className="h-7 flex-1 justify-center gap-1 px-2 text-[11px]"
            title="Record a meeting or lecture — transcribed locally, saved as a note"
          >
            <Mic size={13} /> Capture{recording ? " · live" : ""}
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
                onClick={() => {
                  setMapOpen(false);
                  setView({ kind: "editor", id: d.id });
                }}
                className="flex w-full items-center gap-1 rounded-xl px-2 py-1.5 text-left text-[13px] text-ink"
                style={activeId === d.id && view.kind === "editor" && !mapOpen ? { background: "var(--accent-soft)" } : undefined}
              >
                {d.pinned && <Pin size={12} className="shrink-0 text-accent" />}
                {d.remind_at && <Bell size={12} className="shrink-0 text-ink-soft" />}
                <span className="min-w-0 flex-1 truncate">{d.title || "Untitled"}</span>
                {d.kind === "map" && (
                  <span className="shrink-0 rounded px-1 py-0.5 text-[9px] uppercase" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>
                    map
                  </span>
                )}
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
                  onClick={() => {
                    setMapOpen(false);
                    setView({ kind: "source", id: s.id, title: s.name || s.path, path: s.path });
                  }}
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
          <div className="field-ring tile relative z-30 flex flex-1 items-center gap-2 px-2.5 py-1.5">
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

          <GlassButton
            onClick={() => setMapOpen((v) => !v)}
            accent={mapOpen}
            className="h-9 shrink-0 gap-1.5 px-3 text-[13px]"
            title="Knowledge graph — see how everything connects via [[wikilinks]]"
          >
            <GraphIcon size={15} /> Map
          </GlassButton>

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
        {mapOpen ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1">
              <KnowledgeGraph
                nodes={mapGraph.nodes}
                links={mapGraph.links}
                activeId={activeDocId}
                onOpen={openNode}
                emptyHint="No nodes match. Clear the filters, or link docs with [[wikilinks]] to weave your graph."
              />
            </div>
            {/* The graph's filters were the one top-side control cluster in Workspace with no
                bottom counterpart, so they move down. The node filter is a primary input and the
                counts are status, so both sit beside the deck rather than inside it. */}
            <div className="flex flex-wrap items-center justify-center gap-2 border-t border-[var(--glass-stroke)] px-3 py-2">
              <div className="field-ring tile flex items-center gap-1.5 px-2 py-1">
                <SearchIcon size={13} className="text-ink-soft" />
                <input
                  value={mapQuery}
                  onChange={(e) => setMapQuery(e.target.value)}
                  placeholder="Filter nodes…"
                  className="w-40 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-soft/60"
                />
              </div>
              <ControlDeck
                className="!w-auto flex-1"
                items={[
                  {
                    key: "focus",
                    keep: 70,
                    node: (
                      <FilterToggle active={focus} onClick={() => setFocus((f) => !f)} disabled={!activeDocId} label="Focus" title="Local graph around the open doc" />
                    ),
                  },
                  {
                    key: "files",
                    keep: 60,
                    node: <FilterToggle active={showFiles} onClick={() => setShowFiles((v) => !v)} label="Files" title="Include imported files" />,
                  },
                  {
                    key: "unlinked",
                    keep: 50,
                    node: <FilterToggle active={showGhosts} onClick={() => setShowGhosts((v) => !v)} label="Unlinked" title="Show not-yet-created [[links]]" />,
                  },
                ]}
              />
              <span className="text-[12px] text-ink-soft/70">
                {mapGraph.nodes.length} nodes · {mapGraph.links.length} links
              </span>
            </div>
          </div>
        ) : view.kind === "capture" ? (
          <DocCapture onOpenDoc={openDoc} />
        ) : view.kind === "ask" ? (
          <DocAsk onJump={jumpSource} />
        ) : view.kind === "editor" ? (
          <DocEditor
            key={view.id}
            docId={view.id}
            docs={allDocs}
            sources={allSources}
            onDeleted={() => setView({ kind: "empty" })}
            onOpenRef={(origin, refId, t, p) =>
              origin === "authored"
                ? setView({ kind: "editor", id: refId })
                : setView({ kind: "source", id: refId, title: t, path: p })
            }
            onOpenDoc={openDoc}
            onCreateDoc={createDoc}
          />
        ) : view.kind === "source" ? (
          (() => {
            const src = sources.find((s) => s.id === view.id);
            const hasBlob = !!src?.blob_path;
            const blobUrl = `${API_BASE}/api/m/documents/blob/${view.id}`;
            const lower = (src?.name || view.title || "").toLowerCase();
            const isImg = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/.test(lower);
            const isPdf = /\.pdf$/.test(lower);
            return (
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <div className="mx-auto max-w-2xl">
                  <div className="flex items-center gap-2">
                    <LibraryIcon className="text-accent" />
                    <h2 className="truncate text-lg font-semibold text-ink">{view.title}</h2>
                    <OriginPill origin="imported" />
                    {hasBlob && (
                      <a href={blobUrl} download={src?.name} className="ml-auto shrink-0 text-[12px] text-accent hover:underline">
                        Download original
                      </a>
                    )}
                  </div>
                  {view.path && <p className="mt-1 break-all text-[12px] text-ink-soft">{view.path}</p>}
                  <p className="mt-2 text-[12px] text-ink-soft">
                    Read-only · searchable · citable in answers.
                    {src?.status === "indexing" && " Still indexing…"}
                  </p>
                  {hasBlob && isImg && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={blobUrl} alt={view.title} className="mt-4 max-h-[60vh] rounded-lg border border-[var(--glass-stroke)] object-contain" />
                  )}
                  {hasBlob && isPdf && (
                    <iframe src={blobUrl} title={view.title} className="mt-4 h-[60vh] w-full rounded-lg border border-[var(--glass-stroke)]" />
                  )}
                  {view.excerpt && (
                    <div className="tile mt-4 p-4 text-[14px] leading-relaxed text-ink">
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Matched excerpt</div>
                      {view.excerpt}
                    </div>
                  )}

                  {/* the actual extracted content */}
                  <div className="mt-4">
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">
                        {isImg ? "Extracted text (OCR)" : isPdf ? "Extracted text" : "Content"}
                      </span>
                      {sourceText?.text && (
                        <span className="text-[10px] text-ink-soft/60">{sourceText.text.length.toLocaleString()} chars</span>
                      )}
                    </div>
                    {sourceLoading ? (
                      <p className="text-[13px] text-ink-soft">Loading content…</p>
                    ) : sourceText?.text ? (
                      <pre className="tile max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words p-4 font-sans text-[13px] leading-relaxed text-ink">
                        {sourceText.text}
                      </pre>
                    ) : src?.status === "indexing" ? (
                      <p className="text-[13px] text-ink-soft">Extracting… this appears once indexing finishes.</p>
                    ) : src?.status === "error" ? (
                      <p className="text-[13px]" style={{ color: "var(--danger)" }}>{src.note || "This file couldn't be read."}</p>
                    ) : (
                      <p className="text-[13px] text-ink-soft">
                        {isImg ? "No text was detected in this image." : "No extractable text — download the original to view it."}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })()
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
            <p className="text-[12px] text-ink-soft">PDF, Word, Excel, PowerPoint, EPUB, text &amp; code — indexed for search &amp; ask</p>
          </div>
        </div>
      )}
    </GlassPanel>
  );
}
