"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Dots, Memory as MemoryIcon, Pencil, Pin, Plus, Research as SearchIcon } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { getJSON, postJSON } from "@/lib/api";
import { bubbleIn, SNAPPY } from "@/lib/motion";
import { useChat } from "@/store/chat";
import { useUI } from "@/store/ui";

type Mem = {
  id: string;
  kind: string;
  text: string;
  source: string | null;
  session_id: string | null;
  session_title?: string | null;
  pinned: boolean;
  created_at: string;
};

const KIND_COLOR: Record<string, string> = {
  fact: "var(--info)",
  preference: "var(--warn)",
  goal: "var(--ok)",
  summary: "var(--accent)",
  note: "var(--muted)",
};

/** Human, honest provenance from the stored `source` — no plumbing jargon. */
function provenance(m: Mem): { label: string; jump: boolean } {
  const s = (m.source || "").toLowerCase();
  if (s.startsWith("chat") || s.startsWith("distill")) {
    // Distilled memories carry the session; a manual chat selection doesn't — label them honestly.
    if (m.session_id) return { label: m.session_title ? `From chat · ${m.session_title}` : "Learned from chat", jump: true };
    return { label: "From a chat", jump: false };
  }
  if (s === "agent") return { label: "Saved by the agent", jump: false };
  if (s === "import") return { label: "Imported", jump: false };
  if (s === "note" || s === "notes") return { label: "From a note", jump: false };
  if (s === "doc" || s === "docs" || s === "document" || s === "documents") return { label: "From a document", jump: false };
  return { label: "You added this", jump: false };
}

async function jumpToChat(sessionId: string) {
  try {
    const [msgs, sessions] = await Promise.all([
      getJSON<{ id: string; role: string; content: string }[]>(`/api/m/chat/sessions/${sessionId}/messages`),
      getJSON<{ id: string; persona_id: string | null }[]>(`/api/m/chat/sessions`),
    ]);
    const personaId = sessions.find((s) => s.id === sessionId)?.persona_id ?? null;
    useChat.getState().loadSession(
      sessionId,
      msgs.map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "assistant", content: m.content })),
      personaId,
    );
    useUI.getState().setActiveView("chat");
  } catch {
    /* session gone — ignore */
  }
}

function MemCard({ m, onChanged }: { m: Mem; onChanged: () => void }) {
  const color = KIND_COLOR[m.kind] ?? "var(--muted)";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  const [busy, setBusy] = useState(false);
  const prov = provenance(m);

  const save = async () => {
    const t = draft.trim();
    if (!t || t === m.text) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await postJSON("/api/m/memory/update", { id: m.id, text: t });
      setEditing(false);
      onChanged();
    } finally {
      setBusy(false);
    }
  };
  const togglePin = async () => {
    await postJSON("/api/m/memory/pin", { id: m.id, pinned: !m.pinned });
    onChanged();
  };
  const del = async () => {
    await postJSON("/api/m/memory/delete", { id: m.id });
    onChanged();
  };

  return (
    <motion.div variants={bubbleIn} initial="hidden" animate="show" exit={{ opacity: 0, scale: 0.97 }} layout className="tile p-3">
      <div className="flex items-start gap-2.5">
        <span
          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
          style={{ background: color }}
          title={m.kind}
        />
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-1.5">
              <textarea
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
                  if (e.key === "Escape") {
                    setDraft(m.text);
                    setEditing(false);
                  }
                }}
                rows={2}
                className="w-full resize-none rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[14px] text-ink outline-none"
                style={{ background: "var(--glass-fill-strong)" }}
              />
              <div className="flex items-center justify-end gap-2">
                <button onClick={() => { setDraft(m.text); setEditing(false); }} className="text-[12px] text-ink-soft hover:text-ink">
                  Cancel
                </button>
                <GlassButton accent onClick={save} disabled={busy || !draft.trim()} className="!h-7 px-2.5 text-[12px]">
                  {busy ? "Saving…" : "Save"}
                </GlassButton>
              </div>
            </div>
          ) : (
            <p className="text-[14px] leading-snug text-ink">{m.text}</p>
          )}
          {!editing && (
            <div className="mt-1 flex items-center gap-1 text-[11px] text-ink-soft/80">
              {prov.jump && m.session_id ? (
                <button onClick={() => jumpToChat(m.session_id!)} className="truncate hover:text-accent hover:underline" style={{ color: "var(--accent)" }}>
                  {prov.label}
                </button>
              ) : (
                <span className="truncate">{prov.label}</span>
              )}
            </div>
          )}
        </div>

        {!editing && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              onClick={togglePin}
              className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[var(--glass-fill-strong)]"
              style={{ color: m.pinned ? "var(--accent)" : "var(--text-secondary)" }}
              title={m.pinned ? "Pinned — always in chat context. Click to unpin." : "Pin — always keep this in chat context"}
              aria-label={m.pinned ? "Unpin" : "Pin"}
            >
              <Pin size={15} />
            </button>
            <button
              onClick={() => { setDraft(m.text); setEditing(true); }}
              className="grid h-7 w-7 place-items-center rounded-lg text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
              title="Edit"
              aria-label="Edit memory"
            >
              <Pencil size={14} />
            </button>
            <IconButton onClick={del} aria-label="Delete memory">
              ✕
            </IconButton>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function MemoryPanel() {
  const qc = useQueryClient();
  const { data: items = [], isLoading } = useQuery({
    queryKey: ["memory-list"],
    queryFn: () => getJSON<Mem[]>("/api/m/memory/list"),
  });

  const [text, setText] = useState("");
  const [filter, setFilter] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuRect, setMenuRect] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const refresh = () => qc.invalidateQueries({ queryKey: ["memory-list"] });

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      await postJSON("/api/m/memory/write", { text: t, kind: "auto" });
      setText(""); // clear only on success so a failed write never loses the typed text
      refresh();
    } catch {
      /* keep the input; the backend may just be restarting */
    }
  };

  const exportMem = async () => {
    const data = await getJSON<Mem[]>("/api/m/memory/export");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "gild-memories.json";
    a.click();
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };
  const importMem = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (Array.isArray(parsed)) {
        await postJSON("/api/m/memory/import", { items: parsed });
        refresh();
      }
    } catch {
      /* ignore malformed file */
    }
  };

  // menu open/close + outside-click
  useEffect(() => {
    if (!menuOpen) return;
    const r = menuBtnRef.current?.getBoundingClientRect();
    if (r) setMenuRect({ top: r.bottom + 8, right: window.innerWidth - r.right });
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuBtnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const f = filter.trim().toLowerCase();
  const shown = f ? items.filter((m) => m.text.toLowerCase().includes(f)) : items;
  const pinned = shown.filter((m) => m.pinned);
  const rest = shown.filter((m) => !m.pinned);

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={MemoryIcon} title="Memory" subtitle={`${items.length} thing${items.length === 1 ? "" : "s"} GILD remembers about you`}>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && importMem(e.target.files[0])}
        />
        <button
          ref={menuBtnRef}
          onClick={() => setMenuOpen((v) => !v)}
          className="grid h-8 w-8 place-items-center rounded-lg text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
          aria-label="More"
        >
          <Dots size={18} />
        </button>
      </PanelHeader>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {menuOpen && menuRect && (
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={SNAPPY}
                className="fixed z-[9999] w-44 overflow-hidden rounded-2xl border border-[var(--glass-stroke)] p-1.5 shadow-[var(--shadow-soft)]"
                style={{ top: menuRect.top, right: menuRect.right, background: "var(--glass-fill-strong)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
              >
                <button onClick={() => { fileRef.current?.click(); setMenuOpen(false); }} className="w-full rounded-xl px-3 py-2 text-left text-[13px] text-ink hover:bg-[var(--accent-soft)]">
                  Import JSON…
                </button>
                <button onClick={exportMem} className="w-full rounded-xl px-3 py-2 text-left text-[13px] text-ink hover:bg-[var(--accent-soft)]">
                  Export all
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {/* Add — the hero action */}
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                add();
              }
            }}
            rows={1}
            placeholder="Add something for GILD to remember…"
            className="max-h-32 flex-1 resize-none bg-transparent px-3 py-2 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <MicButton size={9} onText={(t) => setText((p) => (p ? `${p} ${t}` : t))} />
          <GlassButton accent onClick={add} disabled={!text.trim()} aria-label="Add memory" className="h-9 gap-1 px-3 text-sm">
            <Plus size={16} /> Add
          </GlassButton>
        </div>

        {/* Filter — visually distinct (magnifier, instant, no button) */}
        {items.length > 0 && (
          <div className="flex items-center gap-2 px-1">
            <SearchIcon size={14} className="text-ink-soft" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            {filter && (
              <button onClick={() => setFilter("")} className="text-ink-soft hover:text-ink" aria-label="Clear filter">
                ✕
              </button>
            )}
          </div>
        )}

        {/* Feed */}
        {shown.length === 0 ? (
          isLoading ? (
            <div className="py-10 text-center text-sm text-ink-soft">Loading…</div>
          ) : filter ? (
            <div className="py-10 text-center text-sm text-ink-soft">No memories match “{filter}”.</div>
          ) : (
            <EmptyState
              icon={MemoryIcon}
              title="Nothing remembered yet"
              subtitle="Add something above, turn on Remember in chat, or select text anywhere and choose Remember."
              compact
            />
          )
        ) : (
          <div className="space-y-3">
            {pinned.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                  <Pin size={12} /> Pinned
                </div>
                <AnimatePresence initial={false}>
                  {pinned.map((m) => (
                    <MemCard key={m.id} m={m} onChanged={refresh} />
                  ))}
                </AnimatePresence>
              </div>
            )}
            {rest.length > 0 && (
              <div className="space-y-2">
                {pinned.length > 0 && (
                  <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Everything else</div>
                )}
                <AnimatePresence initial={false}>
                  {rest.map((m) => (
                    <MemCard key={m.id} m={m} onChanged={refresh} />
                  ))}
                </AnimatePresence>
              </div>
            )}
          </div>
        )}
      </div>
    </GlassPanel>
  );
}
