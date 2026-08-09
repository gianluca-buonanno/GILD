"use client";

import { motion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { SNAPPY } from "@/lib/motion";

type Align = "left" | "right";

export type Placement = {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  up: boolean;
};

/**
 * One anchored-popover implementation for the whole app.
 *
 * Every control now lives in the bottom ControlDeck, so a menu hard-coded to open downward
 * renders off the bottom of the screen. This measures the space on both sides of the trigger
 * and flips, capping max-height to whatever room it actually has — which also fixes short
 * windows, where "always up" would clip just as badly as "always down".
 *
 * The panel is portaled to document.body with fixed positioning so it overlays everything and
 * stays clickable regardless of the deck's stacking context.
 */
export function useAnchoredPopover({
  width,
  align = "left",
  gap = 8,
}: {
  width: number;
  align?: Align;
  gap?: number;
}) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<Placement | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const place = useCallback(() => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const left =
      align === "right"
        ? Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
        : Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom - gap - 8;
    const above = r.top - gap - 8;
    const up = above > below; // open toward whichever side has more room
    setRect({
      left,
      up,
      maxHeight: Math.max(160, Math.min(up ? above : below, window.innerHeight * 0.7)),
      ...(up ? { bottom: window.innerHeight - r.top + gap } : { top: r.bottom + gap }),
    });
  }, [align, gap, width]);

  const toggle = useCallback(() => {
    setOpen((v) => {
      if (v) return false;
      place();
      return true;
    });
  }, [place]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const reflow = () => place();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", reflow);
    window.addEventListener("scroll", reflow, true); // capture: the deck can ride a scrolling parent
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", reflow);
      window.removeEventListener("scroll", reflow, true);
    };
  }, [open, place]);

  return { triggerRef, menuRef, open, rect, mounted, toggle, close, setOpen, place };
}

/** The frosted panel itself — pair with useAnchoredPopover inside a createPortal. */
export function PopoverPanel({
  rect,
  panelRef,
  width,
  children,
  className = "",
}: {
  rect: Placement;
  panelRef: React.RefObject<HTMLDivElement | null>;
  width: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: rect.up ? 6 : -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: rect.up ? 6 : -6, scale: 0.98 }}
      transition={SNAPPY}
      className={`fixed z-[9999] flex flex-col overflow-hidden rounded-2xl border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)] ${className}`}
      style={{
        left: rect.left,
        top: rect.top,
        bottom: rect.bottom,
        width,
        maxHeight: rect.maxHeight,
        background: "var(--glass-fill-strong)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
    >
      {children}
    </motion.div>
  );
}

/** Section label used at the top of a popover panel. */
export function PopoverTitle({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-[var(--glass-stroke)] px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
      {children}
    </div>
  );
}
