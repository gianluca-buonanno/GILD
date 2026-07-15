"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, useEffect, useMemo, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Graph as GraphIcon, Notes as NotesIcon, Plus } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { SelectionRemember } from "@/components/memory/SelectionRemember";
import { getJSON, postJSON } from "@/lib/api";
import { backlinksFor, buildGraph, parseTags, resolveTitle } from "@/lib/notes/links";

import { NotesGraph } from "./NotesGraph";

type Note = {
  id: string;
  title: string;
  body: string;
  remind_at: string | null;
  channel: string;
  pinned: boolean;
  reminded: boolean;
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
function toIso(local: string): string | null {
  return local ? new Date(local).toISOString() : null;
}

const WIKI = /\[\[([^\]\n]+?)\]\]/g;

export function NotesPanel() {
  const qc = useQueryClient();
  const { data: notes = [] } = useQuery({ queryKey: ["notes"], queryFn: () => getJSON<Note[]>("/api/m/notes/list") });
  const [mode, setMode] = useState<"editor" | "graph">("editor");
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = notes.find((n) => n.id === activeId) ?? null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saved, setSaved] = useState(true);
  const [preview, setPreview] = useState(false);
  const [ac, setAc] = useState<{ open: boolean; query: string; start: number; index: number }>({
    open: false,
    query: "",
    start: 0,
    index: 0,
  });
  const saveTimer = useRef<number | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const noteScopeRef = useRef<HTMLDivElement>(null);

  const graph = useMemo(() => buildGraph(notes), [notes]);
  const tags = useMemo(() => parseTags(body), [body]);
  const backlinks = useMemo(
    () => (active ? backlinksFor(active.id, title, notes) : []),
    [active, title, notes],
  );

  useEffect(() => {
    if (active) {
      setTitle(active.title);
      setBody(active.body);
      setSaved(true);
      setPreview(false);
      setAc((a) => ({ ...a, open: false }));
    }
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => qc.invalidateQueries({ queryKey: ["notes"] });
  const save = async (fields: Record<string, unknown>) => {
    if (!activeId) return;
    await postJSON("/api/m/notes/update", { id: activeId, ...fields });
    setSaved(true);
    refresh();
  };
  const onEdit = (t: string, b: string) => {
    setTitle(t);
    setBody(b);
    setSaved(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => save({ title: t, body: b }), 700);
  };

  // ── linking ────────────────────────────────────────────────────────────────
  const openByTitle = async (t: string) => {
    const found = resolveTitle(t, notes);
    if (found) {
      setActiveId(found.id);
      setMode("editor");
      return;
    }
    const n = await postJSON<Note>("/api/m/notes/create", { title: t });
    refresh();
    setActiveId(n.id);
    setMode("editor");
  };
  const onOpenNode = (id: string) => {
    if (id.startsWith("ghost:")) {
      const node = graph.nodes.find((x) => x.id === id);
      if (node) void openByTitle(node.title);
      return;
    }
    setActiveId(id);
    setMode("editor");
  };
  const renderWikiBody = (b: string) =>
    b.replace(WIKI, (_, inner: string) => {
      const [target, alias] = inner.split("|").map((s) => s.trim());
      const display = alias || target;
      const exists = !!resolveTitle(target, notes);
      return `[${display}](${exists ? "#wiki=" : "#wiki-new="}${encodeURIComponent(target)})`;
    });
  const onPreviewClick = (e: RMouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (href.startsWith("#wiki=")) {
      e.preventDefault();
      void openByTitle(decodeURIComponent(href.slice(6)));
    } else if (href.startsWith("#wiki-new=")) {
      e.preventDefault();
      void openByTitle(decodeURIComponent(href.slice(10)));
    }
  };

  // ── [[ autocomplete ──────────────────────────────────────────────────────
  const acCandidates = useMemo(() => {
    if (!ac.open) return [] as { kind: "open" | "create"; title: string }[];
    const q = ac.query.trim().toLowerCase();
    const matches = notes
      .filter((n) => n.id !== activeId && (n.title || "Untitled").toLowerCase().includes(q))
      .slice(0, 6)
      .map((n) => ({ kind: "open" as const, title: n.title || "Untitled" }));
    const exact = notes.some((n) => (n.title || "").trim().toLowerCase() === q);
    const create = q && !exact ? [{ kind: "create" as const, title: ac.query.trim() }] : [];
    return [...matches, ...create];
  }, [ac, notes, activeId]);

  const syncAc = () => {
    const ta = bodyRef.current;
    if (!ta) return;
    const caret = ta.selectionStart;
    const m = ta.value.slice(0, caret).match(/\[\[([^\]\n]*)$/);
    if (m) {
      const query = m[1];
      const start = caret - query.length;
      setAc((a) => (a.open && a.query === query && a.start === start ? a : { open: true, query, start, index: 0 }));
    } else {
      setAc((a) => (a.open ? { ...a, open: false } : a));
    }
  };
  const selectAc = (cand: { title: string }) => {
    const ta = bodyRef.current;
    const caret = ta ? ta.selectionStart : body.length;
    const next = body.slice(0, ac.start) + cand.title + "]]" + body.slice(caret);
    onEdit(title, next);
    setAc((a) => ({ ...a, open: false }));
    requestAnimationFrame(() => {
      if (!ta) return;
      const pos = ac.start + cand.title.length + 2;
      ta.focus();
      ta.selectionStart = ta.selectionEnd = pos;
    });
  };
  const onBodyKeyDown = (e: RKeyboardEvent<HTMLTextAreaElement>) => {
    if (!ac.open || acCandidates.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAc((a) => ({ ...a, index: Math.min(a.index + 1, acCandidates.length - 1) }));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAc((a) => ({ ...a, index: Math.max(a.index - 1, 0) }));
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      selectAc(acCandidates[Math.min(ac.index, acCandidates.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setAc((a) => ({ ...a, open: false }));
    }
  };

  // ── markdown toolbar ───────────────────────────────────────────────────────
  const applyWrap = (before: string, after = before) => {
    const ta = bodyRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = body.slice(s, e) || (before === "[[" ? "" : "text");
    onEdit(title, body.slice(0, s) + before + sel + after + body.slice(e));
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = s + before.length;
      ta.selectionEnd = s + before.length + sel.length;
      syncAc();
    });
  };
  const applyLine = (prefix: string) => {
    const ta = bodyRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const lineStart = body.lastIndexOf("\n", s - 1) + 1;
    onEdit(title, body.slice(0, lineStart) + prefix + body.slice(lineStart));
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = s + prefix.length;
    });
  };
  const TOOLBAR: { label: string; on: () => void; title: string }[] = [
    { label: "B", title: "Bold", on: () => applyWrap("**") },
    { label: "I", title: "Italic", on: () => applyWrap("_") },
    { label: "H1", title: "Heading 1", on: () => applyLine("# ") },
    { label: "H2", title: "Heading 2", on: () => applyLine("## ") },
    { label: "•", title: "List", on: () => applyLine("- ") },
    { label: "❝", title: "Quote", on: () => applyLine("> ") },
    { label: "</>", title: "Code", on: () => applyWrap("`") },
    { label: "[[ ]]", title: "Link a note", on: () => applyWrap("[[", "]]") },
  ];

  const newNote = async () => {
    const n = await postJSON<Note>("/api/m/notes/create", { title: "Untitled note" });
    refresh();
    setActiveId(n.id);
    setMode("editor");
  };
  const del = async (id: string) => {
    await postJSON("/api/m/notes/delete", { id });
    refresh();
    if (activeId === id) setActiveId(null);
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      {/* top bar: title + Editor/Graph toggle + New */}
      <div className="flex items-center gap-3 border-b border-[var(--glass-stroke)] px-3 py-2.5">
        <NotesIcon className="text-accent" />
        <span className="text-sm font-semibold text-ink">Notes</span>
        <div className="ml-2 flex rounded-lg border border-[var(--glass-stroke)] p-0.5" style={{ background: "var(--glass-fill-strong)" }}>
          {(["editor", "graph"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium capitalize"
              style={mode === m ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
            >
              {m === "graph" && <GraphIcon size={13} />}
              {m === "graph" ? "Graph" : "Editor"}
            </button>
          ))}
        </div>
        <button
          onClick={newNote}
          className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] text-white"
          style={{ background: "var(--bubble-user)" }}
        >
          <Plus size={14} /> New
        </button>
      </div>

      {mode === "graph" ? (
        <div className="min-h-0 flex-1">
          <NotesGraph nodes={graph.nodes} links={graph.links} activeId={activeId} onOpen={onOpenNode} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--glass-stroke)]">
            <div className="flex-1 overflow-y-auto p-2">
              {notes.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-soft">No notes yet.</p>}
              {notes.map((n) => (
                <div
                  key={n.id}
                  className="group flex items-center gap-1 rounded-xl px-2 py-2 text-sm"
                  style={activeId === n.id ? { background: "var(--accent-soft)" } : undefined}
                >
                  <button onClick={() => setActiveId(n.id)} className="min-w-0 flex-1 truncate text-left text-ink">
                    {n.remind_at ? "⏰ " : ""}
                    {n.title || "Untitled"}
                  </button>
                  <IconButton revealOnHover onClick={() => del(n.id)} aria-label="Delete">
                    ✕
                  </IconButton>
                </div>
              ))}
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            {!active ? (
              <EmptyState icon={NotesIcon} title="No note selected" subtitle="Pick a note on the left, or create one with New." />
            ) : (
              <>
                <header className="flex flex-wrap items-center gap-2 border-b border-[var(--glass-stroke)] px-4 py-2.5">
                  <input
                    value={title}
                    onChange={(e) => onEdit(e.target.value, body)}
                    placeholder="Untitled"
                    aria-label="Note title"
                    className="min-w-0 flex-1 bg-transparent text-base font-semibold text-ink outline-none placeholder:text-ink-soft/50"
                  />
                  <span className="text-[11px] text-ink-soft">{saved ? "Saved" : "Saving…"}</span>
                  <button
                    onClick={() => setPreview((p) => !p)}
                    className="rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[11px] text-ink"
                    style={{ background: "var(--glass-fill-strong)" }}
                  >
                    {preview ? "Edit" : "Preview"}
                  </button>
                </header>

                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-b border-[var(--glass-stroke)] px-4 py-1.5">
                    {tags.map((t) => (
                      <span key={t} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                        #{t}
                      </span>
                    ))}
                  </div>
                )}

                {!preview && (
                  <div className="flex flex-wrap items-center gap-0.5 border-b border-[var(--glass-stroke)] px-3 py-1.5">
                    {TOOLBAR.map((b) => (
                      <button
                        key={b.label}
                        onClick={b.on}
                        title={b.title}
                        className="rounded-md px-2 py-1 text-[12px] text-ink-soft transition-colors hover:bg-[var(--accent-soft)] hover:text-ink"
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                )}

                <div ref={noteScopeRef} className="relative min-h-0 flex-1">
                  {preview ? (
                    <div className="notes-preview h-full overflow-auto px-4 py-3 text-[15px] leading-relaxed text-ink" onClick={onPreviewClick}>
                      {body.trim() ? <Markdown content={renderWikiBody(body)} /> : <span className="text-ink-soft">Nothing to preview yet.</span>}
                    </div>
                  ) : (
                    <textarea
                      ref={bodyRef}
                      value={body}
                      onChange={(e) => {
                        onEdit(title, e.target.value);
                        syncAc();
                      }}
                      onKeyDown={onBodyKeyDown}
                      onKeyUp={syncAc}
                      onClick={syncAc}
                      placeholder="Write your note… Markdown supported. Type [[ to link another note."
                      className="h-full w-full resize-none bg-transparent px-4 py-3 text-[15px] leading-relaxed text-ink outline-none placeholder:text-ink-soft/60"
                    />
                  )}

                  {ac.open && acCandidates.length > 0 && (
                    <div className="absolute bottom-3 left-3 z-20 w-64 overflow-hidden rounded-xl border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)]" style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(8px)" }}>
                      <div className="px-3 py-1.5 text-[10px] uppercase tracking-wide text-ink-soft/60">Link a note</div>
                      {acCandidates.map((c, i) => (
                        <button
                          key={c.kind + c.title}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectAc(c);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-ink"
                          style={i === ac.index ? { background: "var(--accent-soft)" } : undefined}
                        >
                          {c.kind === "create" ? (
                            <span className="text-ink-soft">
                              <Plus size={13} className="inline" /> Create “{c.title}”
                            </span>
                          ) : (
                            <span className="truncate">{c.title}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {backlinks.length > 0 && (
                  <div className="max-h-28 overflow-y-auto border-t border-[var(--glass-stroke)] px-4 py-2">
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                      Linked mentions · {backlinks.length}
                    </div>
                    {backlinks.map((b) => (
                      <button
                        key={b.id}
                        onClick={() => setActiveId(b.id)}
                        className="block w-full truncate text-left text-[13px] text-accent hover:underline"
                      >
                        ← {b.title || "Untitled"}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 border-t border-[var(--glass-stroke)] px-4 py-2.5 text-xs text-ink-soft">
                  <span>Remind me:</span>
                  <input
                    type="datetime-local"
                    value={toLocalInput(active.remind_at)}
                    onChange={(e) => save({ remind_at: toIso(e.target.value) })}
                    className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
                  />
                  <select
                    value={active.channel}
                    onChange={(e) => save({ channel: e.target.value })}
                    className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
                  >
                    <option value="browser">Browser</option>
                    <option value="browser,ntfy">Browser + ntfy</option>
                  </select>
                  {active.remind_at && <span>{active.reminded ? "· fired" : "· armed"}</span>}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <SelectionRemember scopeRef={noteScopeRef} source="notes" />
    </GlassPanel>
  );
}
