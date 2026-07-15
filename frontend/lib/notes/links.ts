/** Obsidian-style linking for Notes: [[wikilinks]] (+ [[title|alias]]), #tags, and the note graph.
 *  Everything is derived client-side from the notes list (each note carries its body). */

export type NoteLite = { id: string; title: string; body: string; pinned?: boolean };
export type GraphNode = { id: string; title: string; degree: number; pinned: boolean; ghost: boolean };
export type GraphLink = { source: string; target: string };

const WIKILINK = /\[\[([^\]\n]+?)\]\]/g;
const TAG = /(?:^|[\s(])#([A-Za-z0-9_][A-Za-z0-9_/-]*)/g;

const norm = (t: string) => (t || "Untitled").trim().toLowerCase();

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

export function resolveTitle(title: string, notes: NoteLite[]): NoteLite | undefined {
  const t = norm(title);
  return notes.find((n) => norm(n.title) === t);
}

export function backlinksFor(noteId: string, title: string, notes: NoteLite[]): NoteLite[] {
  const t = norm(title);
  return notes.filter(
    (n) => n.id !== noteId && parseWikilinks(n.body || "").some((l) => norm(l.target) === t),
  );
}

/** Build the knowledge graph: real notes + "ghost" nodes for links to not-yet-created notes. */
export function buildGraph(notes: NoteLite[]): { nodes: GraphNode[]; links: GraphLink[] } {
  const byTitle = new Map<string, NoteLite>();
  for (const n of notes) byTitle.set(norm(n.title), n);

  const nodes = new Map<string, GraphNode>();
  for (const n of notes) {
    nodes.set(n.id, { id: n.id, title: n.title || "Untitled", degree: 0, pinned: !!n.pinned, ghost: false });
  }

  const links: GraphLink[] = [];
  const seen = new Set<string>();
  for (const n of notes) {
    for (const { target } of parseWikilinks(n.body || "")) {
      const resolved = byTitle.get(norm(target));
      const targetId = resolved ? resolved.id : `ghost:${norm(target)}`;
      if (!resolved && !nodes.has(targetId)) {
        nodes.set(targetId, { id: targetId, title: target.trim(), degree: 0, pinned: false, ghost: true });
      }
      if (targetId === n.id) continue;
      const key = `${n.id}->${targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: n.id, target: targetId });
      nodes.get(n.id)!.degree++;
      nodes.get(targetId)!.degree++;
    }
  }
  return { nodes: [...nodes.values()], links };
}
