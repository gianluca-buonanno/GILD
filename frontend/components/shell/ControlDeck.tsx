"use client";

import { AnimatePresence } from "motion/react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Dots } from "@/components/icons";

import { PopoverPanel, PopoverTitle, useAnchoredPopover } from "./Popover";

export type DeckItem = {
  key: string;
  node: ReactNode;
  /** Higher stays visible longer. The lowest-ranked items fold into ⋯ first. Default 50. */
  keep?: number;
  /** Which zone it belongs to — configuration on the left, actions on the right. */
  group?: "config" | "action";
};

const GAP = 8; // matches gap-2
const DIVIDER = 13; // the group separator's rendered footprint
const OVERFLOW_W = 32; // the ⋯ button (h-8 w-8)
const SLACK = 12; // fit with headroom so a rounding error can never cause a wrap
const MENU_W = 240;

/**
 * The single row of controls at the bottom of every panel — every button, toggle, switch and
 * picker a panel owns, in one place, so the eye never has to travel to a header and back.
 *
 * It must never wrap or scroll horizontally, so it caches each item's natural width and folds
 * the lowest-`keep` items into a ⋯ menu until the rest fit. Widths are measured off the LIVE
 * row (children are `shrink-0` inside an `overflow-hidden` track, so they report their natural
 * width even while the row is too narrow) — a hidden mirror row would double-mount stateful
 * controls like the persona picker, giving them two portals and two queries.
 *
 * Page/tab selectors are deliberately NOT deck items: they belong to their own row above.
 */
export function ControlDeck({ items, className = "" }: { items: DeckItem[]; className?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const widths = useRef<Map<string, number>>(new Map());
  const [hidden, setHidden] = useState<string[]>([]);
  const overflow = useAnchoredPopover({ width: MENU_W, align: "right" });

  // An item we've never measured forces one all-visible pass so it can be sized, then folds
  // normally on the next tick. Without this, an item added while the deck is narrow would have
  // no width and could never be placed.
  const unmeasured = items.some((i) => !widths.current.has(i.key));
  const effectiveHidden = unmeasured ? [] : hidden;

  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    const row = rowRef.current;
    if (!wrap || !row) return;

    // Record every visible item, including zero-width ones — a control that renders null (an
    // unsupported Speak toggle, say) genuinely occupies no space, and skipping it would leave it
    // permanently "unmeasured" and pin the deck into its all-visible fallback.
    for (const el of Array.from(row.querySelectorAll<HTMLElement>("[data-deck-key]"))) {
      const k = el.dataset.deckKey;
      if (k) widths.current.set(k, el.offsetWidth);
    }

    const avail = wrap.clientWidth - SLACK;
    if (avail <= 0 || items.some((i) => !widths.current.has(i.key))) return;

    const groups = new Set(items.map((i) => i.group ?? "config"));
    const dividerW = groups.size > 1 ? DIVIDER : 0;

    // Fold order: lowest `keep` first; ties broken right-to-left so later items go first.
    const order = items
      .map((it, i) => ({ i, keep: it.keep ?? 50 }))
      .sort((a, b) => a.keep - b.keep || b.i - a.i)
      .map((x) => x.i);

    const out = new Set<number>();
    const total = () => {
      const shown = items.filter((_, i) => !out.has(i));
      const base =
        shown.reduce((s, it) => s + (widths.current.get(it.key) ?? 0), 0) +
        Math.max(0, shown.length - 1) * GAP +
        dividerW;
      return out.size > 0 ? base + OVERFLOW_W + GAP : base;
    };
    for (const idx of order) {
      if (total() <= avail) break;
      out.add(idx);
    }
    const next = items.filter((_, i) => out.has(i)).map((it) => it.key);
    setHidden((prev) => (prev.join("|") === next.join("|") ? prev : next));
  }, [items]);

  // Re-measure on every commit, not just when the item set changes: a control's own label can
  // change width mid-session ("Save to memory" → "Saving…"), and a ResizeObserver on the
  // container never sees that. A handful of offsetWidth reads is cheap, and setHidden is
  // value-compared so this settles in one extra pass rather than looping.
  useLayoutEffect(() => {
    measure();
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [measure]);

  // Roving focus: the deck is a toolbar, so ←/→ walk it and Home/End jump to the ends.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const row = rowRef.current;
    if (!row) return;
    const focusable = Array.from(
      row.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'),
    );
    if (focusable.length === 0) return;
    const at = focusable.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = focusable.length - 1;
    else if (at < 0) next = 0;
    else next = (at + (e.key === "ArrowRight" ? 1 : -1) + focusable.length) % focusable.length;
    e.preventDefault();
    focusable[next]?.focus();
  };

  const visible = items.filter((i) => !effectiveHidden.includes(i.key));
  const folded = items.filter((i) => effectiveHidden.includes(i.key));
  const config = visible.filter((i) => (i.group ?? "config") === "config");
  const actions = visible.filter((i) => (i.group ?? "config") === "action");

  if (items.length === 0) return null;

  return (
    <div ref={wrapRef} className={`w-full ${className}`}>
      <div
        ref={rowRef}
        role="toolbar"
        aria-label="Panel controls"
        onKeyDown={onKeyDown}
        // `overflow-hidden` keeps a too-wide row from ever scrolling sideways, but it clips to the
        // PADDING box — and the row is exactly as tall as its buttons. GlassButton lifts 1px on
        // hover (whileHover y:-1) and casts a soft shadow, both of which then get sliced off the
        // top. The vertical padding gives that motion somewhere to go; the matching negative margin
        // keeps the row's laid-out height identical, so nothing below shifts.
        className="-my-1.5 flex flex-nowrap items-center justify-center gap-2 overflow-hidden py-1.5"
      >
        {config.map((i) => (
          <span key={i.key} data-deck-key={i.key} className="shrink-0">
            {i.node}
          </span>
        ))}
        {config.length > 0 && actions.length > 0 && (
          <span aria-hidden className="mx-0.5 h-5 w-px shrink-0" style={{ background: "var(--glass-stroke)" }} />
        )}
        {actions.map((i) => (
          <span key={i.key} data-deck-key={i.key} className="shrink-0">
            {i.node}
          </span>
        ))}
        {folded.length > 0 && (
          <span ref={overflow.triggerRef} className="inline-flex shrink-0">
            <button
              type="button"
              onClick={overflow.toggle}
              aria-label={`More controls (${folded.length})`}
              aria-expanded={overflow.open}
              title="More controls"
              className="grid h-8 w-8 place-items-center rounded-lg border text-ink-soft transition-colors hover:bg-[var(--accent-soft)] hover:text-ink"
              style={{ borderColor: "var(--glass-stroke)" }}
            >
              <Dots size={16} />
            </button>
          </span>
        )}
      </div>

      {overflow.mounted &&
        createPortal(
          <AnimatePresence>
            {overflow.open && overflow.rect && folded.length > 0 && (
              <PopoverPanel rect={overflow.rect} panelRef={overflow.menuRef} width={MENU_W}>
                <PopoverTitle>More</PopoverTitle>
                <div className="flex flex-col items-stretch gap-1.5 overflow-y-auto p-2">
                  {folded.map((i) => (
                    <div key={i.key} className="[&>*]:w-full [&_button]:w-full [&_button]:justify-start">
                      {i.node}
                    </div>
                  ))}
                </div>
              </PopoverPanel>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
