"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Memory as MemoryIcon } from "@/components/icons";
import { postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

type Sel = { text: string; x: number; y: number };

/**
 * Watches for a text selection INSIDE `scopeRef` and floats a "Remember" button above it. Clicking
 * saves the selection as a memory tagged with `source`. Handles BOTH regular DOM selections (rendered
 * markdown, chat bubbles) AND text selected inside a <textarea>/<input> (which is not reflected in
 * window.getSelection()). Portaled + fixed-positioned; repositions on scroll/resize.
 */
export function SelectionRemember({
  scopeRef,
  source,
}: {
  scopeRef: React.RefObject<HTMLElement | null>;
  source: string;
}) {
  const [sel, setSel] = useState<Sel | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  const hideTimer = useRef<number | null>(null);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const clearHide = () => {
      if (hideTimer.current) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
    };
    const read = () => {
      const scope = scopeRef.current;
      if (!scope) return setSel(null);
      const active = document.activeElement as HTMLElement | null;
      // Text-control selections aren't exposed via window.getSelection() — read them directly.
      if (active && scope.contains(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")) {
        const el = active as HTMLTextAreaElement | HTMLInputElement;
        const s0 = el.selectionStart ?? 0;
        const e0 = el.selectionEnd ?? 0;
        const text = e0 > s0 ? (el.value ?? "").slice(s0, e0).trim() : "";
        if (text.length < 3) return setSel(null);
        const r = el.getBoundingClientRect();
        clearHide();
        setSaved(false);
        return setSel({ text, x: r.left + r.width / 2, y: r.top + 6 });
      }
      const s = window.getSelection();
      if (!s || s.isCollapsed || s.rangeCount === 0) return setSel(null);
      const text = s.toString().trim();
      if (text.length < 3) return setSel(null);
      if (!s.anchorNode || !scope.contains(s.anchorNode)) return setSel(null);
      const r = s.getRangeAt(0).getBoundingClientRect();
      if (!r || (r.width === 0 && r.height === 0)) return setSel(null);
      clearHide();
      setSaved(false);
      setSel({ text, x: r.left + r.width / 2, y: r.top });
    };
    // Defer so the mouseup that ends a drag-select reads the final selection.
    const onUp = () => window.setTimeout(read, 0);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onUp);
    window.addEventListener("scroll", read, true); // capture: catch scrolling inner containers
    window.addEventListener("resize", read);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keyup", onUp);
      window.removeEventListener("scroll", read, true);
      window.removeEventListener("resize", read);
      clearHide();
    };
  }, [scopeRef]);

  const remember = async () => {
    if (!sel || busy || saved) return; // synchronous guard against a double-click double-write
    setBusy(true);
    try {
      await postJSON("/api/m/memory/write", { text: sel.text, kind: "auto", source });
      setSaved(true);
      window.getSelection()?.removeAllRanges();
      hideTimer.current = window.setTimeout(() => setSel(null), 900);
    } finally {
      setBusy(false);
    }
  };

  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {sel && (
        <motion.div
          initial={{ opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.96 }}
          transition={SNAPPY}
          onMouseDown={(e) => e.preventDefault()} // don't collapse the selection before the click lands
          className="fixed z-[9999] -translate-x-1/2 -translate-y-full"
          style={{ left: sel.x, top: sel.y - 8 }}
        >
          <button
            onClick={remember}
            disabled={saved || busy}
            className="flex items-center gap-1.5 rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-[12px] font-medium text-ink shadow-[var(--shadow-soft)]"
            style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
          >
            <MemoryIcon size={13} className="text-accent" />
            {saved ? "Remembered ✓" : "Remember"}
          </button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
