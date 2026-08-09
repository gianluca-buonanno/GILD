"use client";

import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorView } from "@codemirror/view";
import { useQueryClient } from "@tanstack/react-query";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { type MouseEvent as RMouseEvent, useEffect, useMemo, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Bell, Close, Pencil, Pin, Sparkles } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";
import { type DocLite, resolveTitle, type SourceLite } from "@/lib/documents/graph";
import { useDocSuggest } from "@/lib/streaming/useDocSuggest";
import { themeBase } from "@/lib/theme/themes";
import { useChatModel } from "@/lib/useChatModel";
import { useTheme } from "@/store/theme";

import { DocInsights } from "./DocInsights";
import { DocTransform } from "./DocTransform";

type Doc = {
  id: string;
  title: string;
  kind: string;
  content: string;
  pinned?: boolean;
  remind_at?: string | null;
  channel?: string;
  reminded?: boolean;
};
type Version = { id: string; note: string; created_at: string; preview: string };

const WIKI = /\[\[([^\]\n]+?)\]\]/g;

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const toIso = (local: string): string | null => (local ? new Date(local).toISOString() : null);

function exts(kind: string) {
  if (kind === "html") return [html()];
  if (kind === "markdown") return [markdown()];
  return [];
}

/** The authored-document editor: autosave, AI "Suggest" (optionally grounded on your other docs,
 *  inline diff), version history/revert, and an Insights rail (outline / related / TL;DR).
 *  Self-contained given a docId. Saving a change (re)indexes the doc for search on the backend. */
export function DocEditor({
  docId,
  docs = [],
  sources = [],
  onDeleted,
  onOpenRef,
  onOpenDoc,
  onCreateDoc,
}: {
  docId: string;
  docs?: DocLite[]; // all authored docs — powers [[wikilink]] autocomplete, backlinks & the graph
  sources?: SourceLite[]; // imported files, linkable by title
  onDeleted?: () => void;
  onOpenRef?: (origin: string, refId: string, title: string, path: string) => void;
  onOpenDoc?: (id: string) => void;
  onCreateDoc?: (title: string) => void;
}) {
  const qc = useQueryClient();
  const { model } = useChatModel();
  const themeId = useTheme((s) => s.themeId);
  const cmTheme = themeBase(themeId) === "dark" ? "dark" : "light";

  const [doc, setDoc] = useState<Doc | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [saved, setSaved] = useState(true);
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [instruction, setInstruction] = useState("");
  const [merged, setMerged] = useState("");
  const [showInsights, setShowInsights] = useState(false);
  const [useKnowledge, setUseKnowledge] = useState(false);
  const [showTransform, setShowTransform] = useState(false);
  // Reading is the default: a document opens rendered, and editing is an explicit choice. Opening
  // straight into a source editor made every doc look like a file to maintain rather than a thing
  // to read.
  const [preview, setPreview] = useState(true);
  const [showRemind, setShowRemind] = useState(false);
  const suggest = useDocSuggest();
  const saveTimer = useRef<number | null>(null);
  const cmRef = useRef<ReactCodeMirrorRef>(null);

  // The completion source reads the live docs list through a ref, so the CodeMirror extension can
  // stay stable (recreating extensions re-inits the editor and loses cursor/undo).
  const docsRef = useRef<DocLite[]>(docs);
  docsRef.current = docs;
  const wikiExt = useMemo(
    () =>
      autocompletion({
        override: [
          (ctx: CompletionContext): CompletionResult | null => {
            const before = ctx.matchBefore(/\[\[([^\]\n]*)$/);
            if (!before || (before.from === before.to && !ctx.explicit)) return null;
            const typed = before.text.slice(2);
            const q = typed.trim().toLowerCase();
            const options: Completion[] = docsRef.current
              .filter((d) => d.id !== docId && (d.title || "Untitled").toLowerCase().includes(q))
              .slice(0, 8)
              .map((d) => ({ label: d.title || "Untitled", type: "text", apply: `${d.title || "Untitled"}]]` }));
            const exact = docsRef.current.some((d) => (d.title || "").trim().toLowerCase() === q);
            if (q && !exact)
              options.push({ label: typed.trim(), type: "text", detail: "new", apply: `${typed.trim()}]]` });
            return options.length ? { from: before.from + 2, options, filter: false } : null;
          },
        ],
        icons: false,
      }),
    [docId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    getJSON<Doc>(`/api/m/documents/get/${docId}`)
      .then((d) => {
        if (cancelled) return; // a newer document was selected before this resolved
        setDoc(d);
        setContent(d.content ?? "");
        setTitle(d.title ?? "Untitled");
        setSaved(true);
        setShowRemind(false);
        setPreview(true); // every doc switch lands in reading mode too
        suggest.reset();
      })
      .catch((e) => {
        if (!cancelled) setLoadError((e as Error)?.message ?? "Failed to load this document.");
      });
    return () => {
      cancelled = true;
    };
  }, [docId, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!showVersions) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShowVersions(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showVersions]);

  const mergeExts = useMemo(
    () => [...exts(doc?.kind ?? "text"), unifiedMergeView({ original: content })],
    [doc?.kind, content],
  );

  useEffect(() => {
    if (suggest.suggestion != null) setMerged(suggest.suggestion);
  }, [suggest.suggestion]);

  const save = async (c: string, t: string) => {
    await postJSON("/api/m/documents/update", { id: docId, content: c, title: t });
    setSaved(true);
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] }); // wikilinks/titles feed the knowledge graph
    qc.invalidateQueries({ queryKey: ["doc-related", docId] }); // Related reflects the edited content
  };

  // Reminder / pin metadata edits (folded in from Notes) — separate from content autosave.
  const patch = async (fields: { pinned?: boolean; remind_at?: string | null; channel?: string }) => {
    const body: Record<string, unknown> = { id: docId, ...fields };
    if ("remind_at" in fields) body.reset_reminder = true; // (re)arm delivery on time change
    const d = await postJSON<Doc>("/api/m/documents/update", body);
    setDoc((prev) => (prev ? { ...prev, ...d } : d));
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
  };

  const onChange = (v: string) => {
    setContent(v);
    setSaved(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => save(v, title), 800);
  };

  const del = async () => {
    await postJSON("/api/m/documents/delete", { id: docId });
    qc.invalidateQueries({ queryKey: ["documents"] });
    onDeleted?.();
  };

  const openVersions = async () => {
    setVersions(await getJSON<Version[]>(`/api/m/documents/versions/${docId}`));
    setShowVersions(true);
  };

  const revert = async (versionId: string) => {
    const d = await postJSON<Doc>("/api/m/documents/revert", { id: docId, version_id: versionId });
    setContent(d.content);
    setSaved(true);
    setShowVersions(false);
    qc.invalidateQueries({ queryKey: ["documents"] });
  };

  const acceptSuggestion = async () => {
    if (suggest.suggestion == null) return;
    const final = merged; // merged reflects any per-hunk reject/edit — incl. an intentional empty
    await save(final, title);
    setContent(final);
    suggest.reset();
    setInstruction("");
  };

  /** Dictate straight into the document: insert at the caret, or append if the editor isn't
   *  focused yet. Goes through CodeMirror so it lands in undo history like typed text. */
  const dictateIntoDoc = (text: string) => {
    const t = text.trim();
    if (!t) return;
    const view = cmRef.current?.view;
    if (!view) {
      onChange(content ? `${content} ${t}` : t);
      return;
    }
    const { from, to } = view.state.selection.main;
    const before = view.state.sliceDoc(Math.max(0, from - 1), from);
    const insert = before && !/\s/.test(before) ? ` ${t}` : t;
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
    view.focus();
  };

  const scrollToPos = (pos: number) => {
    const view = cmRef.current?.view;
    if (!view) return;
    const at = Math.min(pos, view.state.doc.length);
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start" }) });
    view.focus();
  };

  // Turn [[wikilinks]] into clickable links in the rendered preview; existing → open, new → create.
  const renderWikiBody = (b: string) =>
    b.replace(WIKI, (_, inner: string) => {
      const [target, alias] = inner.split("|").map((s) => s.trim());
      const display = alias || target;
      const exists = !!resolveTitle(target, docs, sources);
      return `[${display}](${exists ? "#wiki=" : "#wiki-new="}${encodeURIComponent(target)})`;
    });
  const onPreviewClick = (e: RMouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (href.startsWith("#wiki=")) {
      e.preventDefault();
      const target = decodeURIComponent(href.slice(6));
      const r = resolveTitle(target, docs, sources);
      if (r?.kind === "source") onOpenRef?.("imported", r.id, target, "");
      else if (r) onOpenDoc?.(r.id);
    } else if (href.startsWith("#wiki-new=")) {
      e.preventDefault();
      onCreateDoc?.(decodeURIComponent(href.slice(10)));
    }
  };

  // ── rich-text formatting toolbar (applies markdown through CodeMirror) ────────
  const wrapSel = (before: string, after = before) => {
    const view = cmRef.current?.view;
    if (!view) return;
    const sel = view.state.selection.main;
    const inner = view.state.sliceDoc(sel.from, sel.to) || "text";
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: before + inner + after },
      selection: { anchor: sel.from + before.length, head: sel.from + before.length + inner.length },
      scrollIntoView: true,
    });
    view.focus();
  };
  const prefixLines = (prefix: string, numbered = false) => {
    const view = cmRef.current?.view;
    if (!view) return;
    const sel = view.state.selection.main;
    const first = view.state.doc.lineAt(sel.from).number;
    const last = view.state.doc.lineAt(sel.to).number;
    const changes = [];
    let n = 1;
    for (let ln = first; ln <= last; ln++) {
      const line = view.state.doc.line(ln);
      changes.push({ from: line.from, to: line.from, insert: numbered ? `${n++}. ` : prefix });
    }
    view.dispatch({ changes, scrollIntoView: true });
    view.focus();
  };
  const insertWikiLink = () => {
    const view = cmRef.current?.view;
    if (!view) return;
    const sel = view.state.selection.main;
    const inner = view.state.sliceDoc(sel.from, sel.to);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: `[[${inner}]]` },
      selection: { anchor: sel.from + 2 + inner.length }, // caret inside → triggers link autocomplete
      scrollIntoView: true,
    });
    view.focus();
  };
  const TOOLBAR: { label: string; title: string; on: () => void; cls?: string }[] = [
    { label: "B", title: "Bold", on: () => wrapSel("**"), cls: "font-bold" },
    { label: "I", title: "Italic", on: () => wrapSel("_"), cls: "italic" },
    { label: "S", title: "Strikethrough", on: () => wrapSel("~~"), cls: "line-through" },
    { label: "Title", title: "Title (H1)", on: () => prefixLines("# ") },
    { label: "H2", title: "Heading 2", on: () => prefixLines("## ") },
    { label: "H3", title: "Heading 3", on: () => prefixLines("### ") },
    { label: "•", title: "Bulleted list", on: () => prefixLines("- ") },
    { label: "1.", title: "Numbered list", on: () => prefixLines("", true) },
    { label: "❝", title: "Quote", on: () => prefixLines("> ") },
    { label: "</>", title: "Code", on: () => wrapSel("`") },
    { label: "[[ ]]", title: "Link a doc", on: insertWikiLink },
  ];

  const exportMd = () => {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // Keep Unicode letters; strip only filesystem-reserved chars (incl. path separators).
    a.download = `${(title || "document").replace(/[<>:"|?*]+/g, "_").split("/").join("_").split(String.fromCharCode(92)).join("_").trim() || "document"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!doc) {
    if (loadError)
      return (
        <div className="grid flex-1 place-items-center p-6 text-center">
          <div>
            <p className="text-sm text-ink">Couldn&apos;t load this document.</p>
            <p className="mt-1 text-[12px] text-ink-soft">{loadError}</p>
            <GlassButton onClick={() => setReloadKey((k) => k + 1)} className="mt-3 h-8 px-3 text-xs">
              Retry
            </GlassButton>
          </div>
        </div>
      );
    return <div className="grid flex-1 place-items-center text-sm text-ink-soft">Loading…</div>;
  }

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-[var(--glass-stroke)] px-4 py-2.5">
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setSaved(false);
              if (saveTimer.current) window.clearTimeout(saveTimer.current);
              saveTimer.current = window.setTimeout(() => save(content, e.target.value), 800);
            }}
            className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-ink outline-none"
          />
          <span className="text-[11px] text-ink-soft">{saved ? "Saved" : "Saving…"}</span>
          <span className="rounded-full px-2 py-0.5 text-[11px] text-ink" style={{ background: "var(--accent-soft)" }}>
            {doc.kind}
          </span>
          <button
            onClick={() => patch({ pinned: !doc.pinned })}
            title={doc.pinned ? "Unpin" : "Pin to top"}
            aria-pressed={doc.pinned}
            className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--glass-stroke)]"
            style={doc.pinned ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
          >
            <Pin size={15} />
          </button>
          <div className="relative">
            <button
              onClick={() => setShowRemind((v) => !v)}
              title="Reminder"
              aria-pressed={!!doc.remind_at}
              className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--glass-stroke)]"
              style={doc.remind_at ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
            >
              <Bell size={15} />
            </button>
            {showRemind && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setShowRemind(false)} />
                <div
                  className="absolute right-0 top-full z-40 mt-1 w-64 rounded-xl border border-[var(--glass-stroke)] p-3 shadow-[var(--shadow-soft)]"
                  style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}
                >
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Remind me</div>
                  <input
                    type="datetime-local"
                    value={toLocalInput(doc.remind_at)}
                    onChange={(e) => patch({ remind_at: toIso(e.target.value) })}
                    className="w-full rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-[13px] text-ink"
                  />
                  {doc.remind_at && (
                    <div className="mt-2 flex items-center gap-2 text-[12px] text-ink-soft">
                      <select
                        value={doc.channel || "browser"}
                        onChange={(e) => patch({ channel: e.target.value })}
                        className="min-w-0 flex-1 rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
                      >
                        <option value="browser">Browser</option>
                        <option value="browser,ntfy">Browser + ntfy</option>
                      </select>
                      <span className="shrink-0">{doc.reminded ? "fired" : "armed"}</span>
                      <button
                        onClick={() => patch({ remind_at: null })}
                        className="shrink-0 text-ink-soft underline-offset-2 hover:text-ink hover:underline"
                      >
                        clear
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
          {suggest.suggestion == null && (
            <GlassButton
              onClick={() => setPreview((p) => !p)}
              accent={preview}
              className="h-8 gap-1.5 px-3 text-xs"
              title={preview ? "Edit this document (or double-click the text)" : "Back to reading"}
            >
              {preview ? <Pencil size={13} /> : null}
              {preview ? "Edit" : "Done"}
            </GlassButton>
          )}
          <GlassButton onClick={openVersions} className="h-8 px-3 text-xs">
            History
          </GlassButton>
          <GlassButton
            onClick={() => setShowInsights((v) => !v)}
            accent={showInsights}
            className="h-8 gap-1 px-3 text-xs"
            title="Outline, related docs & TL;DR"
          >
            <Sparkles size={14} /> Insights
          </GlassButton>
          <GlassButton onClick={() => setShowTransform(true)} className="h-8 px-3 text-xs" title="Flashcards, action items, or a mind-map">
            Transform
          </GlassButton>
          <GlassButton onClick={exportMd} className="h-8 px-3 text-xs" title="Download as Markdown">
            Export
          </GlassButton>
          <IconButton onClick={del} aria-label="Delete document">
            <Close size={13} />
          </IconButton>
        </header>

        {suggest.suggestion == null && !preview && (
          <div className="flex flex-wrap items-center gap-0.5 border-b border-[var(--glass-stroke)] px-3 py-1.5">
            {/* Dictate into the body, not just into the AI instruction box. */}
            <span className="mr-1">
              <MicButton size={9} onText={dictateIntoDoc} />
            </span>
            {TOOLBAR.map((b) => (
              <button
                key={b.label}
                onClick={b.on}
                title={b.title}
                className={`rounded-md px-2 py-1 text-[12px] text-ink-soft transition-colors hover:bg-[var(--accent-soft)] hover:text-ink ${b.cls ?? ""}`}
              >
                {b.label}
              </button>
            ))}
          </div>
        )}

        {suggest.suggestion == null ? (
          preview ? (
            <div
              className="notes-preview min-h-0 flex-1 overflow-auto px-6 py-4 text-[15px] leading-relaxed text-ink"
              onClick={onPreviewClick}
              // Double-click anywhere in the body drops into editing — the familiar gesture for
              // "let me fix this". Links are excluded so following a [[wikilink]] never does it by
              // accident. (The caret is NOT placed at the clicked word: mapping rendered markdown
              // back to a source offset needs a source map the Markdown renderer doesn't emit.)
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest("a")) return;
                setPreview(false);
              }}
              title="Double-click to edit"
            >
              {content.trim() ? (
                <Markdown content={renderWikiBody(content)} />
              ) : (
                <span className="text-ink-soft">This document is empty — choose Edit to start writing.</span>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <CodeMirror ref={cmRef} value={content} theme={cmTheme} height="100%" extensions={[...exts(doc.kind), wikiExt]} onChange={onChange} />
            </div>
          )
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-1.5">
              <span className="text-[11px] font-semibold uppercase text-accent">
                {suggest.suggesting ? "Generating revision…" : "Review changes"}
              </span>
              {suggest.sources.length > 0 ? (
                <span className="text-[11px] text-ink-soft">
                  Grounded on {suggest.sources.map((s) => s.title).join(", ")}
                </span>
              ) : (
                !suggest.suggesting && (
                  <span className="text-[11px] text-ink-soft">
                    Accept or reject each change inline (or edit), then Accept to save.
                  </span>
                )
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[var(--glass-fill-strong)]">
              {suggest.suggesting ? (
                <CodeMirror value={suggest.suggestion} theme={cmTheme} height="100%" extensions={exts(doc.kind)} editable={false} />
              ) : (
                <CodeMirror value={suggest.suggestion} theme={cmTheme} height="100%" extensions={mergeExts} onChange={setMerged} />
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--glass-stroke)] p-2">
              {suggest.error && <span className="text-xs" style={{ color: "var(--danger)" }}>{suggest.error}</span>}
              <div className="ml-auto flex gap-2">
                <GlassButton onClick={() => suggest.reset()} className="h-8 px-3 text-xs">
                  Discard
                </GlassButton>
                <GlassButton accent onClick={acceptSuggestion} disabled={suggest.suggesting} className="h-8 px-3 text-xs">
                  Accept
                </GlassButton>
              </div>
            </div>
          </div>
        )}

        {suggest.suggestion == null && (
          <div className="border-t border-[var(--glass-stroke)] p-3">
            <div className="tile flex items-center gap-2 p-2">
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && instruction.trim()) suggest.run(docId, instruction, model, useKnowledge);
                }}
                placeholder="Ask AI to edit this document (e.g. 'summarize my notes on X')…"
                className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
              />
              <MicButton size={9} onText={(t) => setInstruction((p) => (p ? `${p} ${t}` : t))} />
              <button
                onClick={() => setUseKnowledge((v) => !v)}
                title="Ground the edit on excerpts from your other documents (cited)"
                className="h-8 shrink-0 rounded-lg border border-[var(--glass-stroke)] px-2.5 text-[12px]"
                style={useKnowledge ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
              >
                Use my docs
              </button>
              <GlassButton
                accent
                disabled={!instruction.trim() || suggest.suggesting}
                onClick={() => suggest.run(docId, instruction, model, useKnowledge)}
                className="h-9 px-4 text-sm"
              >
                {suggest.suggesting ? "Thinking…" : "Suggest"}
              </GlassButton>
            </div>
          </div>
        )}
      </div>

      {showInsights && (
        <DocInsights
          docId={docId}
          title={title}
          content={content}
          docs={docs}
          sources={sources}
          // The scrollable editor is unmounted during suggestion review or rendered preview — disable jump then.
          onScrollTo={suggest.suggestion == null && !preview ? scrollToPos : undefined}
          onOpenRef={(o, r, t, p) => onOpenRef?.(o, r, t, p)}
          onOpenDoc={(id) => onOpenDoc?.(id)}
          onCreateDoc={(t) => onCreateDoc?.(t)}
        />
      )}

      {showVersions && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/30 backdrop-blur-sm" onClick={() => setShowVersions(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Version history"
            className="tile max-h-[70%] w-[28rem] overflow-y-auto p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center">
              <h3 className="font-semibold text-ink">Version history</h3>
              <IconButton onClick={() => setShowVersions(false)} className="ml-auto" aria-label="Close">
                ✕
              </IconButton>
            </div>
            {versions.length === 0 && <p className="py-4 text-center text-sm text-ink-soft">No previous versions.</p>}
            {versions.map((v) => (
              <div key={v.id} className="flex items-center gap-2 border-b border-[var(--glass-stroke)] py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] text-ink-soft">
                    {v.note} · {v.created_at.slice(0, 19).replace("T", " ")}
                  </div>
                  <div className="truncate text-ink">{v.preview}</div>
                </div>
                <GlassButton accent onClick={() => revert(v.id)} className="h-7 px-2 text-[11px]">
                  Revert
                </GlassButton>
              </div>
            ))}
          </div>
        </div>
      )}

      {showTransform && (
        <DocTransform docId={docId} docTitle={title || "Untitled"} onClose={() => setShowTransform(false)} />
      )}
    </div>
  );
}
