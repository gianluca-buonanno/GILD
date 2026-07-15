"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { GlassButton } from "@/components/glass/GlassButton";
import { IconButton } from "@/components/shell/IconButton";
import { postJSON } from "@/lib/api";
import type { GraphLink, GraphNode } from "@/lib/documents/graph";
import { SNAPPY } from "@/lib/motion";

import { KnowledgeGraph } from "./KnowledgeGraph";

type Card = { q: string; a: string };
type MindNode = { id: string; label: string };
type MindEdge = { from: string; to: string };
type Result =
  | { kind: "flashcards"; cards?: Card[]; error?: string }
  | { kind: "actions"; items?: string[]; error?: string }
  | { kind: "mindmap"; nodes?: MindNode[]; edges?: MindEdge[]; error?: string };

const TABS: { kind: "flashcards" | "actions" | "mindmap"; label: string }[] = [
  { kind: "flashcards", label: "Flashcards" },
  { kind: "actions", label: "Action items" },
  { kind: "mindmap", label: "Mind-map" },
];

function Flashcard({ card }: { card: Card }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <button
      onClick={() => setFlipped((f) => !f)}
      className="tile flex min-h-[120px] flex-col p-4 text-left transition-transform hover:-translate-y-0.5"
    >
      <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-soft/60">
        {flipped ? "Answer" : "Question"}
      </span>
      <span className="mt-1.5 text-[14px] leading-snug text-ink">{flipped ? card.a : card.q}</span>
      <span className="mt-auto pt-2 text-[10px] text-ink-soft/50">click to flip</span>
    </button>
  );
}

function Actions({ items, docTitle }: { items: string[]; docTitle: string }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  const [saved, setSaved] = useState(false);
  const toggle = (i: number) =>
    setDone((s) => {
      const n = new Set(s);
      n.has(i) ? n.delete(i) : n.add(i);
      return n;
    });
  const qc = useQueryClient();
  const saveNote = async () => {
    const body = `From [[${docTitle}]]\n\n` + items.map((it, i) => `- [${done.has(i) ? "x" : " "}] ${it}`).join("\n");
    await postJSON("/api/m/documents/create", { title: `Action items — ${docTitle}`, kind: "markdown", content: body });
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
    setSaved(true);
  };
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-2">
      {items.map((it, i) => (
        <button key={i} onClick={() => toggle(i)} className="tile flex items-start gap-2.5 p-2.5 text-left">
          <span
            className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px]"
            style={{
              borderColor: "var(--glass-stroke)",
              background: done.has(i) ? "var(--accent)" : "transparent",
              color: "#fff",
            }}
          >
            {done.has(i) ? "✓" : ""}
          </span>
          <span className={`text-[14px] text-ink ${done.has(i) ? "line-through opacity-60" : ""}`}>{it}</span>
        </button>
      ))}
      <div className="mt-1 flex justify-end">
        <GlassButton accent onClick={saveNote} disabled={saved} className="h-8 px-3 text-xs">
          {saved ? "Saved as doc ✓" : "Save as doc"}
        </GlassButton>
      </div>
    </div>
  );
}

/** One-click transforms of a document: flashcards, an action-item checklist, or a mind-map. */
export function DocTransform({ docId, docTitle, onClose }: { docId: string; docTitle: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"flashcards" | "actions" | "mindmap">("flashcards");
  const [mounted, setMounted] = useState(false);
  const [mapSaved, setMapSaved] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => setMapSaved(false), [kind]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["doc-transform", docId, kind],
    queryFn: () => postJSON<Result>("/api/m/documents/transform", { id: docId, kind }),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const graph = useMemo(() => {
    const empty = { nodes: [] as GraphNode[], links: [] as GraphLink[] };
    if (!data || data.kind !== "mindmap" || !data.nodes) return empty;
    const deg: Record<string, number> = {};
    (data.edges ?? []).forEach((e) => {
      deg[e.from] = (deg[e.from] ?? 0) + 1;
      deg[e.to] = (deg[e.to] ?? 0) + 1;
    });
    const nodes: GraphNode[] = data.nodes.map((n) => ({ id: n.id, title: n.label, degree: deg[n.id] ?? 0, pinned: false, ghost: false, kind: "doc" }));
    const links: GraphLink[] = (data.edges ?? []).map((e) => ({ source: e.from, target: e.to }));
    return { nodes, links };
  }, [data]);

  // Persist the generated mind-map as a standalone concept-map doc that joins the vault graph.
  const addToMap = async () => {
    if (!data || data.kind !== "mindmap" || !data.nodes) return;
    const byId = new Map(data.nodes.map((n) => [n.id, n.label]));
    const concepts = data.nodes.map((n) => n.label);
    const links = (data.edges ?? []).map((e) => [byId.get(e.from) ?? e.from, byId.get(e.to) ?? e.to]);
    await postJSON("/api/m/documents/maps/create", { title: `${docTitle} — Concept Map`, concepts, links });
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
    setMapSaved(true);
  };

  if (!mounted) return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[9998] grid place-items-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.98, y: 8 }}
        animate={{ scale: 1, y: 0 }}
        transition={SNAPPY}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[min(88vh,760px)] w-[min(94vw,1000px)] flex-col overflow-hidden rounded-2xl border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)]"
        style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)" }}
      >
        <header className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-4 py-2.5">
          <span className="truncate text-sm font-semibold text-ink">Transform · {docTitle}</span>
          <div className="ml-2 flex rounded-lg border border-[var(--glass-stroke)] p-0.5" style={{ background: "var(--glass-fill)" }}>
            {TABS.map((t) => (
              <button
                key={t.kind}
                onClick={() => setKind(t.kind)}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                style={kind === t.kind ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button onClick={() => refetch()} disabled={isFetching} className="ml-auto text-[12px] text-accent hover:underline disabled:opacity-50">
            Regenerate
          </button>
          <IconButton onClick={onClose} aria-label="Close">✕</IconButton>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          <AnimatePresence mode="wait">
            <motion.div key={kind} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full">
              {isFetching ? (
                <div className="grid h-full place-items-center text-sm text-ink-soft">Generating {kind}…</div>
              ) : error ? (
                <div className="grid h-full place-items-center text-sm" style={{ color: "var(--danger)" }}>
                  Couldn&apos;t generate. Try Regenerate.
                </div>
              ) : data?.error ? (
                <div className="grid h-full place-items-center text-sm text-ink-soft">{data.error}</div>
              ) : data?.kind === "flashcards" ? (
                (data.cards ?? []).length ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(data.cards ?? []).map((c, i) => (
                      <Flashcard key={i} card={c} />
                    ))}
                  </div>
                ) : (
                  <div className="grid h-full place-items-center text-sm text-ink-soft">No cards produced.</div>
                )
              ) : data?.kind === "actions" ? (
                (data.items ?? []).length ? (
                  <Actions items={data.items ?? []} docTitle={docTitle} />
                ) : (
                  <div className="grid h-full place-items-center text-sm text-ink-soft">No action items found.</div>
                )
              ) : data?.kind === "mindmap" ? (
                graph.nodes.length ? (
                  <div className="relative h-full">
                    <KnowledgeGraph nodes={graph.nodes} links={graph.links} activeId={null} onOpen={() => {}} emptyHint="No concepts extracted." />
                    <GlassButton
                      accent
                      onClick={addToMap}
                      disabled={mapSaved}
                      className="absolute left-3 top-3 z-10 h-8 px-3 text-xs"
                      title="Save this as a concept map that joins your knowledge graph"
                    >
                      {mapSaved ? "Added to Map ✓" : "＋ Add to Map"}
                    </GlassButton>
                  </div>
                ) : (
                  <div className="grid h-full place-items-center text-sm text-ink-soft">No concepts extracted.</div>
                )
              ) : null}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
