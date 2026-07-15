"use client";

import { useEffect, useRef } from "react";

import type { GraphLink, GraphNode } from "@/lib/documents/graph";

type P = { x: number; y: number; vx: number; vy: number };

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  return {
    accent: v("--accent", "#8b7cff"),
    accent2: v("--accent-2", "#b06cff"),
    stroke: v("--glass-stroke", "rgba(150,150,200,0.3)"),
    text: v("--text-primary", "#eee"),
    sub: v("--text-secondary", "#9aa"),
    warn: v("--warn", "#e0a44a"),
  };
}

/** Force-directed knowledge graph over the whole Workspace. Nodes = docs / concept-maps / files /
 *  not-yet-created ghosts, sized by connection count (hubs stand out) and colored by kind. Drag a
 *  node to move it, drag the background to pan, scroll to zoom, click a node to open it. */
export function KnowledgeGraph({
  nodes,
  links,
  activeId,
  onOpen,
  emptyHint = "Nothing to map yet — write docs and link them with [[wikilinks]].",
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  activeId: string | null;
  onOpen: (id: string) => void;
  emptyHint?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef(nodes);
  const linksRef = useRef(links);
  const activeRef = useRef(activeId);
  const onOpenRef = useRef(onOpen);
  nodesRef.current = nodes;
  linksRef.current = links;
  activeRef.current = activeId;
  onOpenRef.current = onOpen;

  const posRef = useRef<Map<string, P>>(new Map());
  const camRef = useRef({ x: 0, y: 0, scale: 1 });
  const hoverRef = useRef<string | null>(null);
  const fitRef = useRef(true); // auto-fit until the user interacts
  const refitRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;

    const resize = () => {
      w = canvas.clientWidth || 1;
      h = canvas.clientHeight || 1;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      refitRef.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const dragRef = { current: null as null | { id: string; moved: boolean } };
    const panRef = {
      current: null as null | { sx: number; sy: number; ox: number; oy: number; moved: boolean },
    };
    const radius = (n: GraphNode) => 3.5 + Math.sqrt(n.degree) * 2.6;
    const ensure = () => {
      const pos = posRef.current;
      const ids = new Set(nodesRef.current.map((n) => n.id));
      for (const id of [...pos.keys()]) if (!ids.has(id)) pos.delete(id);
      let i = 0;
      for (const n of nodesRef.current) {
        if (!pos.has(n.id)) {
          const a = (i * 2.399963) % (Math.PI * 2);
          pos.set(n.id, { x: Math.cos(a) * (40 + i * 4), y: Math.sin(a) * (40 + i * 4), vx: 0, vy: 0 });
        }
        i++;
      }
    };

    const step = () => {
      const ns = nodesRef.current;
      const ls = linksRef.current;
      const pos = posRef.current;
      const REP = 1400;
      const SPRING = 0.015;
      const LEN = 70;
      const CENTER = 0.012;
      for (const n of ns) {
        const p = pos.get(n.id);
        if (!p) continue;
        let fx = -p.x * CENTER;
        let fy = -p.y * CENTER;
        for (const m of ns) {
          if (m.id === n.id) continue;
          const q = pos.get(m.id);
          if (!q) continue;
          let dx = p.x - q.x;
          let dy = p.y - q.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) {
            dx = (n.id < m.id ? 1 : -1) * 0.5;
            dy = 0.3;
            d2 = 0.34;
          }
          const f = Math.min(REP / d2, 4);
          const d = Math.sqrt(d2);
          fx += (dx / d) * f;
          fy += (dy / d) * f;
        }
        (p as P & { _fx: number; _fy: number })._fx = fx;
        (p as P & { _fx: number; _fy: number })._fy = fy;
      }
      for (const l of ls) {
        const a = pos.get(l.source);
        const b = pos.get(l.target);
        if (!a || !b) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) + 0.01;
        const f = SPRING * (d - LEN);
        dx = (dx / d) * f;
        dy = (dy / d) * f;
        const ap = a as P & { _fx: number; _fy: number };
        const bp = b as P & { _fx: number; _fy: number };
        ap._fx += dx;
        ap._fy += dy;
        bp._fx -= dx;
        bp._fy -= dy;
      }
      const dragging = dragRef.current?.id;
      for (const n of ns) {
        const p = pos.get(n.id) as (P & { _fx: number; _fy: number }) | undefined;
        if (!p) continue;
        if (n.id === dragging) {
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        p.vx = (p.vx + (p._fx || 0)) * 0.82;
        p.vy = (p.vy + (p._fy || 0)) * 0.82;
        p.vx = Math.max(-8, Math.min(8, p.vx));
        p.vy = Math.max(-8, Math.min(8, p.vy));
        p.x += p.vx;
        p.y += p.vy;
      }
    };

    const fit = () => {
      const pos = posRef.current;
      const ns = nodesRef.current;
      if (ns.length === 0) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of ns) {
        const p = pos.get(n.id);
        if (!p) continue;
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      if (!isFinite(minX)) return;
      const bw = Math.max(maxX - minX, 1);
      const bh = Math.max(maxY - minY, 1);
      const pad = 60;
      const scale = Math.max(0.25, Math.min(2.2, Math.min((w - pad) / bw, (h - pad) / bh)));
      camRef.current.scale = scale;
      camRef.current.x = w / 2 - ((minX + maxX) / 2) * scale;
      camRef.current.y = h / 2 - ((minY + maxY) / 2) * scale;
    };

    let frame = 0;
    let colors = readColors();
    const colorFor = (n: GraphNode) =>
      n.kind === "map" ? colors.accent2 : n.kind === "source" ? colors.warn : colors.accent;
    const draw = () => {
      const cam = camRef.current;
      const ns = nodesRef.current;
      const ls = linksRef.current;
      const pos = posRef.current;
      if (frame % 20 === 0) colors = readColors();
      const toS = (p: P) => ({ x: p.x * cam.scale + cam.x, y: p.y * cam.scale + cam.y });
      ctx.clearRect(0, 0, w, h);

      const hover = hoverRef.current;
      const active = activeRef.current;
      const neighbors = new Set<string>();
      if (hover) {
        neighbors.add(hover);
        for (const l of ls) {
          if (l.source === hover) neighbors.add(l.target);
          if (l.target === hover) neighbors.add(l.source);
        }
      }

      // edges
      for (const l of ls) {
        const a = pos.get(l.source);
        const b = pos.get(l.target);
        if (!a || !b) continue;
        const sa = toS(a);
        const sb = toS(b);
        const lit = hover && (l.source === hover || l.target === hover);
        ctx.strokeStyle = lit ? colors.accent : colors.stroke;
        ctx.globalAlpha = hover ? (lit ? 0.9 : 0.15) : 0.4;
        ctx.lineWidth = lit ? 1.6 : 1;
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // nodes + labels
      const showAll = ns.length <= 60;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const n of ns) {
        const p = pos.get(n.id);
        if (!p) continue;
        const s = toS(p);
        const r = radius(n) * Math.max(0.6, Math.min(cam.scale, 2));
        const dim = hover ? !neighbors.has(n.id) : false;
        ctx.globalAlpha = dim ? 0.35 : 1;
        if (n.ghost) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = colors.sub;
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.beginPath();
          if (n.kind === "map") {
            // diamond for concept maps so they read as a different type at a glance
            ctx.moveTo(s.x, s.y - r * 1.25);
            ctx.lineTo(s.x + r * 1.25, s.y);
            ctx.lineTo(s.x, s.y + r * 1.25);
            ctx.lineTo(s.x - r * 1.25, s.y);
            ctx.closePath();
          } else if (n.kind === "source") {
            ctx.rect(s.x - r, s.y - r, r * 2, r * 2); // square for imported files
          } else {
            ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
          }
          ctx.fillStyle = n.id === hover ? colors.accent2 : colorFor(n);
          ctx.fill();
          if (n.pinned) {
            ctx.beginPath();
            ctx.arc(s.x, s.y, r + 2, 0, Math.PI * 2);
            ctx.strokeStyle = colors.warn;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          if (n.id === active) {
            ctx.beginPath();
            ctx.arc(s.x, s.y, r + 3.5, 0, Math.PI * 2);
            ctx.strokeStyle = colors.text;
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }
        if (showAll || n.degree >= 3 || n.id === hover || n.id === active) {
          const label = n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title;
          ctx.font = "11px system-ui, -apple-system, sans-serif";
          ctx.fillStyle = n.ghost ? colors.sub : colors.text;
          ctx.globalAlpha = dim ? 0.3 : 0.85;
          ctx.fillText(label, s.x, s.y + r + 3);
        }
        ctx.globalAlpha = 1;
      }
    };

    let raf = 0;
    let running = true;
    const loop = () => {
      if (!running) return;
      ensure();
      step();
      if (refitRef.current || fitRef.current) {
        fit();
        refitRef.current = false;
      }
      draw();
      frame++;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // ── interaction ──────────────────────────────────────────────────────────
    const localPt = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const hitTest = (sx: number, sy: number): string | null => {
      const cam = camRef.current;
      const pos = posRef.current;
      let best: string | null = null;
      let bestD = Infinity;
      for (const n of nodesRef.current) {
        const p = pos.get(n.id);
        if (!p) continue;
        const x = p.x * cam.scale + cam.x;
        const y = p.y * cam.scale + cam.y;
        const r = Math.max(radius(n) * Math.max(0.6, Math.min(cam.scale, 2)), 8) + 4;
        const d = Math.hypot(sx - x, sy - y);
        if (d <= r && d < bestD) {
          bestD = d;
          best = n.id;
        }
      }
      return best;
    };

    const onMove = (e: PointerEvent) => {
      const { x, y } = localPt(e);
      if (dragRef.current) {
        const cam = camRef.current;
        const p = posRef.current.get(dragRef.current.id);
        if (p) {
          p.x = (x - cam.x) / cam.scale;
          p.y = (y - cam.y) / cam.scale;
          p.vx = 0;
          p.vy = 0;
        }
        dragRef.current.moved = true;
        fitRef.current = false;
        return;
      }
      if (panRef.current) {
        const pn = panRef.current;
        camRef.current.x = pn.ox + (x - pn.sx);
        camRef.current.y = pn.oy + (y - pn.sy);
        if (Math.hypot(x - pn.sx, y - pn.sy) > 3) pn.moved = true;
        fitRef.current = false;
        return;
      }
      hoverRef.current = hitTest(x, y);
      canvas.style.cursor = hoverRef.current ? "pointer" : "grab";
    };
    const onDown = (e: PointerEvent) => {
      const { x, y } = localPt(e);
      const hit = hitTest(x, y);
      canvas.setPointerCapture?.(e.pointerId);
      if (hit) dragRef.current = { id: hit, moved: false };
      else panRef.current = { sx: x, sy: y, ox: camRef.current.x, oy: camRef.current.y, moved: false };
    };
    const onUp = (e: PointerEvent) => {
      if (dragRef.current && !dragRef.current.moved) onOpenRef.current(dragRef.current.id);
      dragRef.current = null;
      panRef.current = null;
      const { x, y } = localPt(e);
      hoverRef.current = hitTest(x, y);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const cam = camRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const ns = Math.max(0.15, Math.min(4, cam.scale * factor));
      cam.x = mx - ((mx - cam.x) * ns) / cam.scale;
      cam.y = my - ((my - cam.y) * ns) / cam.scale;
      cam.scale = ns;
      fitRef.current = false;
    };

    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, []);

  return (
    <div className="relative h-full w-full">
      <canvas ref={canvasRef} className="h-full w-full" style={{ touchAction: "none", cursor: "grab" }} />
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 text-[11px] text-ink-soft/70">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: "var(--accent)" }} /> doc</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rotate-45" style={{ background: "var(--accent-2)" }} /> map</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5" style={{ background: "var(--warn)" }} /> file</span>
        </div>
        <span>drag to pan · scroll to zoom · click a node to open</span>
      </div>
      <button
        onClick={() => {
          fitRef.current = true;
          refitRef.current = true;
        }}
        className="absolute right-3 top-3 rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1 text-[11px] text-ink"
        style={{ background: "var(--glass-fill-strong)" }}
      >
        Recenter
      </button>
      {nodes.length === 0 && (
        <div className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-ink-soft">
          {emptyHint}
        </div>
      )}
    </div>
  );
}
