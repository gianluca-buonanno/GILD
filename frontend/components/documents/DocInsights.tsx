"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getJSON } from "@/lib/api";
import { backlinksFor, type DocLite, outgoingLinks, parseTags, type SourceLite } from "@/lib/documents/graph";
import { useDocSummary } from "@/lib/streaming/useDocSummary";

type Related = { ref_id: string; origin: string; title: string; path: string };

/** Parse markdown headings into a jump-able outline, tracking each heading's char offset. */
function parseOutline(content: string) {
  const out: { level: number; text: string; pos: number; key: string }[] = [];
  let pos = 0;
  content.split("\n").forEach((line, i) => {
    const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: m[2].trim(), pos, key: `${i}-${pos}` });
    pos += line.length + 1; // + newline
  });
  return out;
}

/** Right-rail document intelligence: TL;DR (on demand), a clickable heading outline, and related docs. */
export function DocInsights({
  docId,
  title,
  content,
  docs = [],
  sources = [],
  onScrollTo,
  onOpenRef,
  onOpenDoc,
  onCreateDoc,
}: {
  docId: string;
  title: string;
  content: string;
  docs?: DocLite[];
  sources?: SourceLite[];
  onScrollTo?: (pos: number) => void; // absent while the editor is unmounted (suggestion review)
  onOpenRef: (origin: string, refId: string, title: string, path: string) => void;
  onOpenDoc?: (id: string) => void;
  onCreateDoc?: (title: string) => void;
}) {
  const outline = useMemo(() => parseOutline(content), [content]);
  const stats = useMemo(() => {
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    return { words, mins: Math.max(1, Math.round(words / 200)) };
  }, [content]);
  const tags = useMemo(() => parseTags(content), [content]);
  const outgoing = useMemo(
    () => outgoingLinks({ id: docId, title, body: content }, docs, sources),
    [docId, title, content, docs, sources],
  );
  const backlinks = useMemo(() => backlinksFor(docId, title, docs), [docId, title, docs]);
  const summary = useDocSummary();
  const { data: related = [] } = useQuery({
    queryKey: ["doc-related", docId],
    queryFn: () => getJSON<Related[]>(`/api/m/documents/related/${docId}?k=5`),
    staleTime: 30_000,
  });

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-l border-[var(--glass-stroke)] p-3">
      {stats.words > 0 && (
        <div className="text-[11px] text-ink-soft/70">
          {stats.words.toLocaleString()} words · ~{stats.mins} min read
        </div>
      )}
      <section>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">TL;DR</span>
          <button
            onClick={() => summary.run(docId)}
            disabled={summary.loading}
            className="text-[11px] text-accent hover:underline disabled:opacity-50"
          >
            {summary.loading ? "…" : summary.summary ? "Redo" : "Summarize"}
          </button>
        </div>
        {summary.summary ? (
          <p className="text-[12.5px] leading-relaxed text-ink">{summary.summary}</p>
        ) : (
          <p className="text-[12px] text-ink-soft/70">{summary.loading ? "Reading…" : "Generate a quick summary."}</p>
        )}
      </section>

      {outline.length > 0 && (
        <section>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Outline</div>
          <div className="space-y-0.5">
            {outline.map((h) => (
              <button
                key={h.key}
                onClick={() => onScrollTo?.(h.pos)}
                disabled={!onScrollTo}
                className="block w-full truncate rounded-md py-1 pr-1.5 text-left text-[12.5px] text-ink-soft enabled:hover:bg-[var(--accent-soft)] enabled:hover:text-ink disabled:opacity-50"
                style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
                title={h.text}
              >
                {h.text}
              </button>
            ))}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Related</div>
          <div className="space-y-1">
            {related.map((r) => (
              <button
                key={r.ref_id}
                onClick={() => onOpenRef(r.origin, r.ref_id, r.title, r.path)}
                className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-[var(--accent-soft)]"
                title={r.path || r.title}
              >
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{r.title}</span>
                <span
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] uppercase tracking-wide"
                  style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  {r.origin === "authored" ? "doc" : "file"}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {tags.length > 0 && (
        <section>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Tags</div>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t) => (
              <span key={t} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                #{t}
              </span>
            ))}
          </div>
        </section>
      )}

      {outgoing.length > 0 && (
        <section>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Links</div>
          <div className="space-y-0.5">
            {outgoing.map((l) => (
              <button
                key={l.title}
                onClick={() =>
                  l.id
                    ? l.kind === "source"
                      ? onOpenRef("imported", l.id, l.title, "")
                      : onOpenDoc?.(l.id)
                    : onCreateDoc?.(l.title)
                }
                className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] hover:bg-[var(--accent-soft)]"
                title={l.id ? "Open" : "Create this doc"}
              >
                <span className="text-ink-soft">→</span>
                <span className={`min-w-0 flex-1 truncate ${l.id ? "text-ink" : "text-ink-soft/70 italic"}`}>{l.title}</span>
                {!l.id && <span className="shrink-0 text-[9px] uppercase text-ink-soft/50">new</span>}
              </button>
            ))}
          </div>
        </section>
      )}

      {backlinks.length > 0 && (
        <section>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
            Linked mentions · {backlinks.length}
          </div>
          <div className="space-y-0.5">
            {backlinks.map((b) => (
              <button
                key={b.id}
                onClick={() => onOpenDoc?.(b.id)}
                className="block w-full truncate rounded-md px-1.5 py-1 text-left text-[12.5px] text-accent hover:bg-[var(--accent-soft)]"
              >
                ← {b.title || "Untitled"}
              </button>
            ))}
          </div>
        </section>
      )}

      {outline.length === 0 &&
        related.length === 0 &&
        tags.length === 0 &&
        outgoing.length === 0 &&
        backlinks.length === 0 &&
        !summary.summary &&
        !summary.loading && (
          <p className="text-[12px] leading-relaxed text-ink-soft/60">
            Insights grow with your document — headings become a clickable outline, similar docs surface here, and
            [[wikilinks]] weave it into your graph.
          </p>
        )}
    </aside>
  );
}
