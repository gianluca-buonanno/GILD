"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Library as LibraryIcon, Plus, Send, Stop } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";
import { useLibrary } from "@/lib/streaming/useLibrary";

type Source = {
  id: string;
  path: string;
  kind: string;
  status: string;
  file_count: number;
  chunk_count: number;
  note: string;
};

function basename(p: string): string {
  const s = p.replace(/[\\/]+$/, "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return i >= 0 ? s.slice(i + 1) : s;
}

export function LibraryPanel() {
  const qc = useQueryClient();
  const { data: sources = [], isLoading } = useQuery({
    queryKey: ["library-sources"],
    queryFn: () => getJSON<Source[]>("/api/m/library/sources"),
    refetchInterval: (q) =>
      (q.state.data as Source[] | undefined)?.some((s) => s.status === "indexing") ? 2000 : false,
  });
  const lib = useLibrary();
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");

  const refresh = () => qc.invalidateQueries({ queryKey: ["library-sources"] });
  const add = async () => {
    const p = path.trim();
    if (!p || lib.adding) return;
    setPath("");
    await lib.addSource(p, refresh);
    refresh();
  };
  const del = async (id: string) => {
    await postJSON("/api/m/library/delete", { id });
    refresh();
  };
  const ask = () => {
    if (query.trim()) lib.ask(query);
  };

  return (
    <GlassPanel className="flex h-full overflow-hidden">
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--glass-stroke)]">
        <div className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-3 py-3">
          <LibraryIcon className="text-accent" />
          <span className="text-sm font-semibold text-ink">Library</span>
        </div>

        <div className="border-b border-[var(--glass-stroke)] p-2">
          <div className="tile flex items-center gap-1 p-1.5">
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="Paste a folder or file path…"
              className="min-w-0 flex-1 bg-transparent px-2 py-1 text-[12px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            <GlassButton onClick={add} disabled={!path.trim() || lib.adding} className="h-7 px-2 text-[11px]">
              <Plus size={14} />
            </GlassButton>
          </div>
          {lib.progress && <p className="px-1 pt-1.5 text-[11px] text-ink-soft">{lib.progress}</p>}
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {isLoading ? (
            <p className="px-2 py-4 text-center text-xs text-ink-soft">Loading…</p>
          ) : (
            sources.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-ink-soft">
                No sources yet. Add a folder of docs or code above.
              </p>
            )
          )}
          {sources.map((s) => (
            <div key={s.id} className="group flex items-center gap-1 rounded-xl px-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="truncate text-ink">{basename(s.path)}</div>
                <div className="truncate text-[10px] text-ink-soft">
                  {s.status === "indexing"
                    ? "indexing…"
                    : s.status === "error"
                      ? s.note || "error"
                      : `${s.file_count} files · ${s.chunk_count} chunks`}
                </div>
              </div>
              <IconButton revealOnHover onClick={() => del(s.id)} aria-label="Remove source">
                ✕
              </IconButton>
            </div>
          ))}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {!lib.answer && !lib.asking && (
            <EmptyState
              icon={LibraryIcon}
              title="Chat with your files"
              subtitle="Add a folder on the left, then ask anything — answers are grounded in your own documents, with citations. 100% local."
            />
          )}
          {lib.error && (
            <div className="rounded-full bg-rose-500/15 px-4 py-2 text-sm" style={{ color: "var(--danger)" }}>
              {lib.error}
            </div>
          )}
          {(lib.answer || lib.asking) && (
            <div className="tile p-4 text-[15px] leading-relaxed text-ink">
              {lib.answer ? <Markdown content={lib.answer} /> : <span className="text-ink-soft">Searching your library…</span>}
            </div>
          )}
          {lib.sources.length > 0 && (
            <div className="tile p-3">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Sources</div>
              <ol className="space-y-0.5">
                {lib.sources.map((s) => (
                  <li key={s.n} className="truncate text-[12px] text-ink-soft">
                    <span className="text-accent">[{s.n}]</span> {s.title}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className="border-t border-[var(--glass-stroke)] p-3">
          <div className="tile flex items-end gap-2 p-2">
            <textarea
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  ask();
                }
              }}
              rows={1}
              placeholder="Ask your library…"
              className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            {lib.asking ? (
              <GlassButton accent onClick={lib.stop} aria-label="Stop">
                <Stop />
              </GlassButton>
            ) : (
              <GlassButton accent onClick={ask} disabled={!query.trim()} aria-label="Ask">
                <Send />
              </GlassButton>
            )}
          </div>
          <p className="px-2 pt-1.5 text-center text-[11px] text-ink-soft/60">
            Grounded in your files · cited · 100% local
          </p>
        </div>
      </div>
    </GlassPanel>
  );
}
