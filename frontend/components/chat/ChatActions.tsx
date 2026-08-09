"use client";

import type { ReactNode } from "react";

import { Speaker, SpeakerOff } from "@/components/icons";

/**
 * The shared control vocabulary — the pill and the Speak toggle that every conversational
 * surface (Chat, Workspace Ask, Screen Sage, Deep Research, Agent) is built from.
 *
 * The row that used to live here is gone: layout is now `components/shell/ControlDeck`, which
 * owns the single bottom row for EVERY panel including the non-chat ones. Keeping a second
 * row component around would let the two conventions drift apart again.
 */
export function ActionPill({
  onClick,
  disabled,
  title,
  active,
  children,
  className = "",
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  active?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors enabled:hover:bg-[var(--accent-soft)] enabled:hover:text-ink disabled:opacity-40 ${className}`}
      style={
        active
          ? { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)" }
          : { borderColor: "var(--glass-stroke)", color: "var(--text-secondary)" }
      }
    >
      {children}
    </button>
  );
}

type SpeechCtl = { supported: boolean; enabled: boolean; toggle: () => void };

/** The "Speak" toggle — reads AI answers aloud with a local OS voice.
 *
 *  No `mounted` prop needed: `useSpeech` resolves `supported` after mount, so this renders null on
 *  the server AND on the client's first pass, and `enabled` starts false on both. */
export function SpeakToggle({ speech }: { speech: SpeechCtl }) {
  if (!speech.supported) return null;
  const on = speech.enabled;
  return (
    <ActionPill
      onClick={speech.toggle}
      active={on}
      title={on ? "Spoken replies on — answers are read aloud with a local voice" : "Speak answers aloud (local voice)"}
    >
      {on ? <Speaker size={14} /> : <SpeakerOff size={14} />} Speak
    </ActionPill>
  );
}
