/** Obsidian-style linking for the unified Workspace: [[wikilinks]] (+ [[title|alias]]), #tags, and
 *  the knowledge graph. Every authored document participates; imported sources can be linked to by
 *  title. All derived client-side from the doc bodies (this is what the /graph endpoint returns). */

export type NodeKind = "doc" | "map" | "source" | "ghost";
export type DocLite = { id: string; title: string; body: string; pinned?: boolean; kind?: string };
export type SourceLite = { id: string; title: string };
export type GraphNode = {
  id: string;
  title: string;
  degree: number;
  pinned: boolean;
  ghost: boolean;
  kind: NodeKind;
};
export type GraphLink = { source: string; target: string };

const WIKILINK = /\[\[([^\]\n]+?)\]\]/g;
const TAG = /(?:^|[\s(])#([A-Za-z0-9_][A-Za-z0-9_/-]*)/g;

const norm = (t: string) => (t || "Untitled").trim().toLowerCase();
const kindOf = (kind?: string): NodeKind => (kind === "map" ? "map" : "doc");

export function parseWikilinks(body: string): { target: string; alias: string }[] {
  const out: { target: string; alias: string }[] = [];
  WIKILINK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK.exec(body)) !== null) {
    const [target, alias] = m[1].split("|").map((s) => s.trim());
    if (target) out.push({ target, alias: alias || target });
  }
  return out;
}

export function parseTags(body: string): string[] {
  const out = new Set<string>();
  TAG.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(body)) !== null) out.add(m[1]);
  return [...out];
}

/** Resolve a [[title]] to a real doc (preferred) or an imported source, by case-folded title. */
export function resolveTitle(
  title: string,
  docs: DocLite[],
  sources: SourceLite[] = [],
): { id: string; kind: NodeKind } | undefined {
  const t = norm(title);
  const d = docs.find((n) => norm(n.title) === t);
  if (d) return { id: d.id, kind: kindOf(d.kind) };
  const s = sources.find((n) => norm(n.title) === t);
  if (s) return { id: s.id, kind: "source" };
  return undefined;
}

/** Docs that link to `title` via a [[wikilink]] (incoming references). */
export function backlinksFor(docId: string, title: string, docs: DocLite[]): DocLite[] {
  const t = norm(title);
  return docs.filter(
    (n) => n.id !== docId && parseWikilinks(n.body || "").some((l) => norm(l.target) === t),
  );
}

/** The [[wikilinks]] a doc points OUT to, resolved to targets (or ghosts for not-yet-created). */
export function outgoingLinks(
  doc: DocLite,
  docs: DocLite[],
  sources: SourceLite[] = [],
): { title: string; id: string | null; kind: NodeKind }[] {
  const seen = new Set<string>();
  const out: { title: string; id: string | null; kind: NodeKind }[] = [];
  for (const { target } of parseWikilinks(doc.body || "")) {
    const key = norm(target);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = resolveTitle(target, docs, sources);
    out.push({ title: target.trim(), id: r?.id ?? null, kind: r?.kind ?? "ghost" });
  }
  return out;
}

/** Build the knowledge graph: real docs + (optionally) imported sources + "ghost" nodes for links
 *  to not-yet-created titles. `degree` sizes the node so hubs stand out. */
export function buildGraph(
  docs: DocLite[],
  opts: { sources?: SourceLite[]; includeSources?: boolean } = {},
): { nodes: GraphNode[]; links: GraphLink[] } {
  const sources = opts.sources ?? [];
  const byTitle = new Map<string, { id: string; kind: NodeKind }>();
  for (const s of sources) byTitle.set(norm(s.title), { id: s.id, kind: "source" });
  for (const d of docs) byTitle.set(norm(d.title), { id: d.id, kind: kindOf(d.kind) }); // docs win ties

  const nodes = new Map<string, GraphNode>();
  for (const d of docs) {
    nodes.set(d.id, {
      id: d.id,
      title: d.title || "Untitled",
      degree: 0,
      pinned: !!d.pinned,
      ghost: false,
      kind: kindOf(d.kind),
    });
  }
  if (opts.includeSources) {
    for (const s of sources) {
      if (!nodes.has(s.id))
        nodes.set(s.id, { id: s.id, title: s.title || "file", degree: 0, pinned: false, ghost: false, kind: "source" });
    }
  }

  const links: GraphLink[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    for (const { target } of parseWikilinks(d.body || "")) {
      const resolved = byTitle.get(norm(target));
      // Skip links to a source unless sources are shown (avoids dangling edges to hidden nodes).
      if (resolved?.kind === "source" && !opts.includeSources) continue;
      const targetId = resolved ? resolved.id : `ghost:${norm(target)}`;
      if (!resolved && !nodes.has(targetId)) {
        nodes.set(targetId, { id: targetId, title: target.trim(), degree: 0, pinned: false, ghost: true, kind: "ghost" });
      }
      if (targetId === d.id) continue;
      const key = `${d.id}->${targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: d.id, target: targetId });
      nodes.get(d.id)!.degree++;
      const tn = nodes.get(targetId);
      if (tn) tn.degree++;
    }
  }
  return { nodes: [...nodes.values()], links };
}

/** Local graph: the subgraph within `depth` hops of `rootId` (Obsidian's focused view). */
export function focusGraph(
  graph: { nodes: GraphNode[]; links: GraphLink[] },
  rootId: string | null,
  depth = 1,
): { nodes: GraphNode[]; links: GraphLink[] } {
  if (!rootId || !graph.nodes.some((n) => n.id === rootId)) return graph;
  const adj = new Map<string, Set<string>>();
  for (const l of graph.links) {
    (adj.get(l.source) ?? adj.set(l.source, new Set()).get(l.source)!).add(l.target);
    (adj.get(l.target) ?? adj.set(l.target, new Set()).get(l.target)!).add(l.source);
  }
  const keep = new Set<string>([rootId]);
  let frontier = [rootId];
  for (let i = 0; i < depth; i++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!keep.has(nb)) {
          keep.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }
  return {
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    links: graph.links.filter((l) => keep.has(l.source) && keep.has(l.target)),
  };
}

/** Filter a graph to nodes whose title matches a query, plus optionally hide ghosts/sources. */
export function filterGraph(
  graph: { nodes: GraphNode[]; links: GraphLink[] },
  opts: { query?: string; showGhosts?: boolean } = {},
): { nodes: GraphNode[]; links: GraphLink[] } {
  const q = (opts.query || "").trim().toLowerCase();
  const keep = new Set<string>();
  for (const n of graph.nodes) {
    if (!opts.showGhosts && n.ghost) continue;
    if (q && !n.title.toLowerCase().includes(q)) continue;
    keep.add(n.id);
  }
  return {
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    links: graph.links.filter((l) => keep.has(l.source) && keep.has(l.target)),
  };
}
