"use client";

import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { unifiedMergeView } from "@codemirror/merge";
import CodeMirror from "@uiw/react-codemirror";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { themeBase } from "@/lib/theme/themes";
import { useTheme } from "@/store/theme";
import { useEffect, useMemo, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Documents as DocsIcon, Plus } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { useDocSuggest } from "@/lib/streaming/useDocSuggest";
import { useChatModel } from "@/lib/useChatModel";

type DocMeta = { id: string; title: string; kind: string; updated_at: string };
type Doc = { id: string; title: string; kind: string; content: string };
type Version = { id: string; note: string; created_at: string; preview: string };

const KINDS = ["markdown", "html", "csv", "text"];

function exts(kind: string) {
  if (kind === "html") return [html()];
  if (kind === "markdown") return [markdown()];
  return [];
}

export function DocumentsPanel() {
  const qc = useQueryClient();
  const { model } = useChatModel();
  const themeId = useTheme((s) => s.themeId);
  const cmTheme = themeBase(themeId) === "dark" ? "dark" : "light";

  const { data: docs = [], isLoading } = useQuery({
    queryKey: ["documents"],
    queryFn: () => getJSON<DocMeta[]>("/api/m/documents/list"),
  });

  const [activeId, setActiveId] = useState<string | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [saved, setSaved] = useState(true);
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [instruction, setInstruction] = useState("");
  const [merged, setMerged] = useState("");
  const suggest = useDocSuggest();
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!activeId) {
      setDoc(null);
      return;
    }
    let cancelled = false;
    getJSON<Doc>(`/api/m/documents/get/${activeId}`)
      .then((d) => {
        if (cancelled) return; // a newer document was selected before this resolved
        setDoc(d);
        setContent(d.content ?? "");
        setTitle(d.title ?? "Untitled");
        setSaved(true);
        suggest.reset();
      })
      .catch(() => {
        /* stale or failed fetch — ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close the version-history dialog on Escape.
  useEffect(() => {
    if (!showVersions) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowVersions(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showVersions]);

  // Inline diff review: render the suggested doc against the current one as the base, with
  // per-hunk accept/reject controls. `content` is stable while a suggestion is under review.
  const mergeExts = useMemo(
    () => [...exts(doc?.kind ?? "text"), unifiedMergeView({ original: content })],
    [doc?.kind, content],
  );

  // Track the merged result (hunk accept/reject + manual edits); default to the whole suggestion.
  useEffect(() => {
    if (suggest.suggestion != null) setMerged(suggest.suggestion);
  }, [suggest.suggestion]);

  const save = async (c: string, t: string) => {
    if (!activeId) return;
    await postJSON("/api/m/documents/update", { id: activeId, content: c, title: t });
    setSaved(true);
    qc.invalidateQueries({ queryKey: ["documents"] });
  };

  const onChange = (v: string) => {
    setContent(v);
    setSaved(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => save(v, title), 800);
  };

  const newDoc = async () => {
    const d = await postJSON<Doc>("/api/m/documents/create", {
      title: "Untitled",
      kind: "markdown",
      content: "",
    });
    qc.invalidateQueries({ queryKey: ["documents"] });
    setActiveId(d.id);
  };

  const del = async (id: string) => {
    await postJSON("/api/m/documents/delete", { id });
    qc.invalidateQueries({ queryKey: ["documents"] });
    if (activeId === id) setActiveId(null);
  };

  const openVersions = async () => {
    if (!activeId) return;
    setVersions(await getJSON<Version[]>(`/api/m/documents/versions/${activeId}`));
    setShowVersions(true);
  };

  const revert = async (versionId: string) => {
    if (!activeId) return;
    const d = await postJSON<Doc>("/api/m/documents/revert", { id: activeId, version_id: versionId });
    setContent(d.content);
    setSaved(true);
    setShowVersions(false);
    qc.invalidateQueries({ queryKey: ["documents"] });
  };

  const acceptSuggestion = async () => {
    if (suggest.suggestion == null || !activeId) return;
    const final = merged || suggest.suggestion; // merged reflects any per-hunk reject/edit
    await save(final, title);
    setContent(final);
    suggest.reset();
    setInstruction("");
  };

  return (
    <GlassPanel className="flex h-full overflow-hidden">
      {/* Document list */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--glass-stroke)]">
        <div className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-3">
          <DocsIcon className="text-accent" />
          <span className="text-sm font-semibold text-ink">Documents</span>
          <button onClick={newDoc} className="ml-auto grid h-7 w-7 place-items-center rounded-full text-white" style={{ background: "var(--bubble-user)" }} aria-label="New document">
            <Plus size={15} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {isLoading ? (
            <p className="px-2 py-4 text-center text-xs text-ink-soft">Loading…</p>
          ) : (
            docs.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-soft">No documents yet.</p>
          )}
          {docs.map((d) => (
            <div
              key={d.id}
              className="group flex items-center gap-1 rounded-xl px-2 py-2 text-sm"
              style={activeId === d.id ? { background: "var(--accent-soft)" } : undefined}
            >
              <button onClick={() => setActiveId(d.id)} className="min-w-0 flex-1 truncate text-left text-ink">
                {d.title || "Untitled"}
              </button>
              <IconButton revealOnHover onClick={() => del(d.id)} aria-label="Delete">
                ✕
              </IconButton>
            </div>
          ))}
        </div>
      </aside>

      {/* Editor */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!doc ? (
          <EmptyState
            icon={DocsIcon}
            title="No document open"
            subtitle="Select a document on the left, or create one with +."
          />
        ) : (
          <>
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
              <GlassButton onClick={openVersions} className="h-8 px-3 text-xs">
                History
              </GlassButton>
            </header>

            {suggest.suggestion == null ? (
              <div className="min-h-0 flex-1 overflow-auto">
                <CodeMirror value={content} theme={cmTheme} height="100%" extensions={exts(doc.kind)} onChange={onChange} />
              </div>
            ) : (
              // AI suggestion review — inline diff against the current document
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-1.5">
                  <span className="text-[11px] font-semibold uppercase text-accent">
                    {suggest.suggesting ? "Generating revision…" : "Review changes"}
                  </span>
                  {!suggest.suggesting && (
                    <span className="text-[11px] text-ink-soft">
                      Accept or reject each change inline (or edit), then Accept to save.
                    </span>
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

            {/* AI instruction bar */}
            {suggest.suggestion == null && (
              <div className="border-t border-[var(--glass-stroke)] p-3">
                <div className="tile flex items-center gap-2 p-2">
                  <input
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && instruction.trim() && activeId) suggest.run(activeId, instruction, model);
                    }}
                    placeholder="Ask AI to edit this document (e.g. 'tighten the intro')…"
                    className="flex-1 bg-transparent px-3 py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
                  />
                  <GlassButton
                    accent
                    disabled={!instruction.trim() || suggest.suggesting || !activeId}
                    onClick={() => activeId && suggest.run(activeId, instruction, model)}
                    className="h-9 px-4 text-sm"
                  >
                    {suggest.suggesting ? "Thinking…" : "Suggest"}
                  </GlassButton>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Versions overlay */}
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
              <IconButton onClick={() => setShowVersions(false)} className="ml-auto" aria-label="Close">✕</IconButton>
            </div>
            {versions.length === 0 && <p className="py-4 text-center text-sm text-ink-soft">No previous versions.</p>}
            {versions.map((v) => (
              <div key={v.id} className="flex items-center gap-2 border-b border-[var(--glass-stroke)] py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] text-ink-soft">{v.note} · {v.created_at.slice(0, 19).replace("T", " ")}</div>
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
    </GlassPanel>
  );
}
