"use client";

import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { unifiedMergeView } from "@codemirror/merge";
import { useQueryClient } from "@tanstack/react-query";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";
import { useDocSuggest } from "@/lib/streaming/useDocSuggest";
import { themeBase } from "@/lib/theme/themes";
import { useChatModel } from "@/lib/useChatModel";
import { useTheme } from "@/store/theme";

type Doc = { id: string; title: string; kind: string; content: string };
type Version = { id: string; note: string; created_at: string; preview: string };

function exts(kind: string) {
  if (kind === "html") return [html()];
  if (kind === "markdown") return [markdown()];
  return [];
}

/** The authored-document editor: autosave, AI "Suggest" (inline diff), and version history/revert.
 *  Self-contained given a docId. Saving a change (re)indexes the doc for search on the backend. */
export function DocEditor({ docId, onDeleted }: { docId: string; onDeleted?: () => void }) {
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
  const suggest = useDocSuggest();
  const saveTimer = useRef<number | null>(null);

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
    <div className="flex min-h-0 flex-1 flex-col">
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
        <IconButton onClick={del} aria-label="Delete document">
          ✕
        </IconButton>
      </header>

      {suggest.suggestion == null ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <CodeMirror value={content} theme={cmTheme} height="100%" extensions={exts(doc.kind)} onChange={onChange} />
        </div>
      ) : (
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

      {suggest.suggestion == null && (
        <div className="border-t border-[var(--glass-stroke)] p-3">
          <div className="tile flex items-center gap-2 p-2">
            <input
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && instruction.trim()) suggest.run(docId, instruction, model);
              }}
              placeholder="Ask AI to edit this document (e.g. 'tighten the intro')…"
              className="flex-1 bg-transparent px-3 py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            <GlassButton
              accent
              disabled={!instruction.trim() || suggest.suggesting}
              onClick={() => suggest.run(docId, instruction, model)}
              className="h-9 px-4 text-sm"
            >
              {suggest.suggesting ? "Thinking…" : "Suggest"}
            </GlassButton>
          </div>
        </div>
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
    </div>
  );
}
