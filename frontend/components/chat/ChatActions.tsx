"use client";

import type { ReactNode } from "react";

import { Speaker, SpeakerOff } from "@/components/icons";

/** The shared post-response action row used at the bottom of every conversational surface
 *  (Chat, Workspace Ask, Screen Sage, Deep Research, Agent) — so Regenerate / Follow up / New /
 *  Speak look and behave the same platform-wide. Panels compose <ActionPill>s + <SpeakToggle>. */
export function ChatActions({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center justify-center gap-2 ${className}`}>{children}</div>
  );
}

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

/** The "Speak" toggle — reads AI answers aloud with a local OS voice. Pass `mounted` on any surface
 *  that is server-rendered (Chat) to avoid a hydration mismatch; client-only panels can omit it. */
export function SpeakToggle({ speech, mounted = true }: { speech: SpeechCtl; mounted?: boolean }) {
  if (!speech.supported) return null;
  const on = mounted && speech.enabled;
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
