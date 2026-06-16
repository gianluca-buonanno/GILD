"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Memory as MemoryIcon, Plus } from "@/components/icons";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { bubbleIn } from "@/lib/motion";

type Mem = {
  id: string;
  kind: string;
  text: string;
  source: string | null;
  session_id: string | null;
  pinned: boolean;
  created_at: string;
};

const KINDS = ["fact", "preference", "goal", "summary", "note"];
const KIND_COLOR: Record<string, string> = {
  fact: "#38bdf8",
  preference: "#f59e0b",
  goal: "#10b981",
  summary: "#a78bfa",
  note: "#a1a1aa",
};

function MemCard({ m, onDelete }: { m: Mem; onDelete: (id: string) => void }) {
  const color = KIND_COLOR[m.kind] ?? "#a1a1aa";
  return (
    <motion.div variants={bubbleIn} initial="hidden" animate="show" layout className="tile flex items-start gap-3 p-3">
      <span
        className="mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        style={{ color, background: `${color}28` }}
      >
        {m.kind}
      </span>
      <p className="min-w-0 flex-1 text-[14px] leading-snug text-ink">{m.text}</p>
      <button
        onClick={() => onDelete(m.id)}
        className="shrink-0 rounded-full px-2 py-1 text-[11px] text-ink-soft hover:text-ink"
        aria-label="Delete memory"
      >
        ✕
      </button>
    </motion.div>
  );
}

export function MemoryPanel() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: ["memory-list"],
    queryFn: () => getJSON<Mem[]>("/api/m/memory/list"),
  });
  const { data: stats } = useQuery({
    queryKey: ["memory-stats"],
    queryFn: () => getJSON<{ count: number; vectors: number }>("/api/m/memory/stats"),
  });

  const [q, setQ] = useState("");
  const [results, setResults] = useState<Mem[] | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState("fact");
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["memory-list"] });
    qc.invalidateQueries({ queryKey: ["memory-stats"] });
  };

  const search = async () => {
    if (!q.trim()) {
      setResults(null);
      return;
    }
    setResults(await getJSON<Mem[]>(`/api/m/memory/recall?q=${encodeURIComponent(q)}&k=8`));
  };

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    await postJSON("/api/m/memory/write", { text: t, kind });
    setText("");
    refresh();
  };

  const del = async (id: string) => {
    await postJSON("/api/m/memory/delete", { id });
    setResults((r) => (r ? r.filter((m) => m.id !== id) : r));
    refresh();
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

  const shown = results ?? items;

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--glass-stroke)] px-4 py-3">
        <MemoryIcon className="text-accent" />
        <div className="mr-auto">
          <h1 className="text-sm font-semibold text-ink">Memory</h1>
          <p className="text-[11px] text-ink-soft">
            {stats?.count ?? items.length} memories · hybrid vector + keyword recall
          </p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && importMem(e.target.files[0])}
        />
        <button
          onClick={() => fileRef.current?.click()}
          className="rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          Import
        </button>
        <button
          onClick={exportMem}
          className="rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          Export
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Recall */}
        <div className="tile flex items-center gap-2 p-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="Search your memory (semantic + keyword)…"
            className="flex-1 bg-transparent px-3 py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          {results !== null && (
            <button
              onClick={() => {
                setQ("");
                setResults(null);
              }}
              className="rounded-full px-3 py-1.5 text-xs text-ink-soft hover:text-ink"
            >
              Clear
            </button>
          )}
          <GlassButton accent onClick={search} className="h-9 px-4 text-sm">
            Recall
          </GlassButton>
        </div>

        {/* Add */}
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add();
            }}
            rows={1}
            placeholder="Add a memory… (⌘/Ctrl+Enter)"
            className="max-h-32 flex-1 resize-none bg-transparent px-3 py-2 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            aria-label="Memory kind"
            className="rounded-full border border-[var(--glass-stroke)] px-2 py-1.5 text-xs text-ink"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <GlassButton accent onClick={add} disabled={!text.trim()} aria-label="Add memory" className="h-9 px-3">
            <Plus size={16} />
          </GlassButton>
        </div>

        {results !== null && (
          <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
            {results.length} recall result{results.length === 1 ? "" : "s"}
          </div>
        )}

        <div className="space-y-2">
          {shown.length === 0 ? (
            <div className="py-10 text-center text-sm text-ink-soft">
              {results !== null ? "No matches." : "No memories yet — add one or let the agent learn over time."}
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {shown.map((m) => (
                <MemCard key={m.id} m={m} onDelete={del} />
              ))}
            </AnimatePresence>
          )}
        </div>
      </div>
    </GlassPanel>
  );
}
