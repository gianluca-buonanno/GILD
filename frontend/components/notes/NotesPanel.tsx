"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Notes as NotesIcon, Plus } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";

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

export function NotesPanel() {
  const qc = useQueryClient();
  const { data: notes = [] } = useQuery({ queryKey: ["notes"], queryFn: () => getJSON<Note[]>("/api/m/notes/list") });
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = notes.find((n) => n.id === activeId) ?? null;
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saved, setSaved] = useState(true);
  const [preview, setPreview] = useState(false);
  const saveTimer = useRef<number | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (active) {
      setTitle(active.title);
      setBody(active.body);
      setSaved(true);
      setPreview(false);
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

  // Markdown formatting helpers — wrap the selection or prefix the current line.
  const applyWrap = (before: string, after = before) => {
    const ta = bodyRef.current;
    if (!ta) return;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = body.slice(s, e) || "text";
    onEdit(title, body.slice(0, s) + before + sel + after + body.slice(e));
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = s + before.length;
      ta.selectionEnd = s + before.length + sel.length;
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
  ];
  const newNote = async () => {
    const n = await postJSON<Note>("/api/m/notes/create", { title: "Untitled note" });
    refresh();
    setActiveId(n.id);
  };
  const del = async (id: string) => {
    await postJSON("/api/m/notes/delete", { id });
    refresh();
    if (activeId === id) setActiveId(null);
  };

  return (
    <GlassPanel className="flex h-full overflow-hidden">
      <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--glass-stroke)]">
        <div className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-3">
          <NotesIcon className="text-accent" />
          <span className="text-sm font-semibold text-ink">Notes</span>
          <button onClick={newNote} className="ml-auto grid h-7 w-7 place-items-center rounded-full text-white" style={{ background: "var(--bubble-user)" }} aria-label="New note">
            <Plus size={15} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {notes.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-soft">No notes yet.</p>}
          {notes.map((n) => (
            <div key={n.id} className="group flex items-center gap-1 rounded-xl px-2 py-2 text-sm" style={activeId === n.id ? { background: "var(--accent-soft)" } : undefined}>
              <button onClick={() => setActiveId(n.id)} className="min-w-0 flex-1 truncate text-left text-ink">
                {n.remind_at ? "⏰ " : ""}
                {n.title || "Untitled"}
              </button>
              <IconButton revealOnHover onClick={() => del(n.id)} aria-label="Delete">✕</IconButton>
            </div>
          ))}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {!active ? (
          <EmptyState
            icon={NotesIcon}
            title="No note selected"
            subtitle="Pick a note on the left, or create one with +."
          />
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

            {preview ? (
              <div className="min-h-0 flex-1 overflow-auto px-4 py-3 text-[15px] leading-relaxed text-ink">
                {body.trim() ? (
                  <Markdown content={body} />
                ) : (
                  <span className="text-ink-soft">Nothing to preview yet.</span>
                )}
              </div>
            ) : (
              <textarea
                ref={bodyRef}
                value={body}
                onChange={(e) => onEdit(title, e.target.value)}
                placeholder="Write your note… (Markdown supported)"
                className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 text-[15px] leading-relaxed text-ink outline-none placeholder:text-ink-soft/60"
              />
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
    </GlassPanel>
  );
}
