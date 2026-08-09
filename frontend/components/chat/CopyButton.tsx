"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Check, Copy } from "@/components/icons";

import { ActionPill } from "./ChatActions";

/** Copy text, preferring the async Clipboard API and falling back to a hidden textarea.
 *  The fallback matters: the Electron shell and any non-secure origin can leave
 *  navigator.clipboard undefined or permission-blocked. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Copy state with a self-clearing "Copied" flash. */
export function useCopy(ms = 1600) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const copy = useCallback(
    async (text: string) => {
      const ok = await writeClipboard(text);
      setState(ok ? "copied" : "failed");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), ms);
    },
    [ms],
  );

  return { state, copy };
}

type Props = {
  /** The exact text placed on the clipboard — raw markdown, not rendered HTML. */
  text: string;
  /** "icon" sits inside a message bubble; "pill" joins a ChatActions row. */
  variant?: "icon" | "pill";
  label?: string;
  className?: string;
};

/** Copy an assistant response verbatim. Available on every conversational surface. */
export function CopyButton({ text, variant = "icon", label = "Copy", className = "" }: Props) {
  const { state, copy } = useCopy();
  const done = state === "copied";
  const title = done ? "Copied" : state === "failed" ? "Copy failed" : `${label} response`;
  const Glyph = done ? Check : Copy;

  if (variant === "pill") {
    return (
      <ActionPill onClick={() => copy(text)} title={title} active={done} className={className}>
        <Glyph size={14} /> {done ? "Copied" : label}
      </ActionPill>
    );
  }

  return (
    <button
      type="button"
      onClick={() => copy(text)}
      title={title}
      aria-label={title}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-ink-soft transition-colors hover:border-[var(--glass-stroke)] hover:bg-[var(--accent-soft)] hover:text-ink focus-visible:border-[var(--glass-stroke)] focus-visible:opacity-100 ${className}`}
      style={done ? { color: "var(--accent)" } : undefined}
    >
      <Glyph size={14} />
      <span className="sr-only" role="status">
        {done ? "Copied to clipboard" : ""}
      </span>
    </button>
  );
}
