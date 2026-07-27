"use client";

import { ChatIcon, Compare as CompareIcon, Research as ResearchIcon } from "@/components/icons";

export type ChatMode = "chat" | "research" | "compare";

const MODES: { id: ChatMode; label: string; Icon: (p: { size?: number }) => React.ReactElement }[] = [
  { id: "chat", label: "Chat", Icon: ChatIcon },
  { id: "research", label: "Research", Icon: ResearchIcon },
  { id: "compare", label: "Compare", Icon: CompareIcon },
];

/** Segmented toggle that turns the Chat tab into a Chat / Deep Research / Compare surface — lives in
 *  the bottom control deck next to Regenerate / Follow up / New. */
export function ModeSwitch({
  mode,
  onChange,
  className = "",
}: {
  mode: ChatMode;
  onChange: (m: ChatMode) => void;
  className?: string;
}) {
  return (
    <div className={`flex justify-center ${className}`}>
      <div
        className="inline-flex rounded-full border border-[var(--glass-stroke)] p-0.5"
        style={{ background: "var(--glass-fill-strong)" }}
        role="tablist"
        aria-label="Chat mode"
      >
        {MODES.map(({ id, label, Icon }) => {
          const on = mode === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={on}
              onClick={() => onChange(id)}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors"
              style={on ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
            >
              <Icon size={14} /> {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
