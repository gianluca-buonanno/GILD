"use client";

import { AnimatePresence, motion } from "motion/react";

import { Close, FileIcon } from "@/components/icons";
import { SNAPPY } from "@/lib/motion";
import { type Attachment, humanSize } from "@/lib/useAttachments";

const STATE: Record<Attachment["status"], { label: string; tone: string }> = {
  indexing: { label: "reading…", tone: "var(--text-secondary)" },
  ready: { label: "", tone: "var(--text-secondary)" },
  error: { label: "couldn't read", tone: "var(--danger)" },
  missing: { label: "removed from workspace", tone: "var(--warn)" },
};

/** The files this chat can see: one chip per attachment, with its ingestion state and its
 *  own Workspace/chat-only switch (retroactive, so the choice isn't locked in at drop time). */
export function AttachBar({
  items,
  rejected,
  onRemove,
  onSetSaved,
  onDismissRejected,
}: {
  items: Attachment[];
  rejected: string[];
  onRemove: (id: string) => void;
  onSetSaved: (id: string, saved: boolean) => void;
  onDismissRejected: () => void;
}) {
  if (items.length === 0 && rejected.length === 0) return null;

  return (
    <div className="mb-2 space-y-1.5">
      {rejected.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl px-2.5 py-1.5 text-[11.5px]" style={{ background: "rgba(244,63,94,0.12)", color: "var(--danger)" }}>
          <span className="flex-1">
            {rejected.map((r) => (r.endsWith(".") ? r : `${r} — over the 25 MB limit`)).join(" · ")}
          </span>
          <button onClick={onDismissRejected} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss">
            <Close size={13} />
          </button>
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <AnimatePresence initial={false}>
              {items.map((a) => {
                const s = STATE[a.status] ?? STATE.ready;
                return (
                  <motion.span
                    key={a.id}
                    layout
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={SNAPPY}
                    className="flex max-w-[280px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px]"
                    style={{ borderColor: "var(--glass-stroke)", background: "var(--glass-fill)" }}
                    title={a.note || `${a.name}${a.size ? ` · ${humanSize(a.size)}` : ""}`}
                  >
                    <FileIcon size={13} className="shrink-0 text-ink-soft" />
                    <span className="truncate text-ink">{a.name}</span>
                    {a.size > 0 && <span className="shrink-0 text-[10.5px] text-ink-soft">{humanSize(a.size)}</span>}
                    {s.label && (
                      <span className="shrink-0 text-[10.5px]" style={{ color: s.tone }}>
                        {s.label}
                      </span>
                    )}
                    {a.status === "indexing" && (
                      <motion.span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: "var(--accent)" }}
                        animate={{ opacity: [0.3, 1, 0.3] }}
                        transition={{ duration: 1.1, repeat: Infinity }}
                      />
                    )}
                    {a.status !== "missing" && (
                      <button
                        onClick={() => onSetSaved(a.id, !a.saved)}
                        className="shrink-0 rounded-full px-1.5 text-[10px]"
                        style={
                          a.saved
                            ? { background: "var(--accent-soft)", color: "var(--text-primary)" }
                            : { color: "var(--text-secondary)" }
                        }
                        title={
                          a.saved
                            ? "Saved to Workspace under imports — click to keep it to this chat instead"
                            : "This chat only — deleted with the chat. Click to save it to the Workspace."
                        }
                      >
                        {a.saved ? "in workspace" : "chat only"}
                      </button>
                    )}
                    <button
                      onClick={() => onRemove(a.id)}
                      className="shrink-0 text-ink-soft hover:text-[var(--danger)]"
                      aria-label={`Remove ${a.name}`}
                    >
                      <Close size={12} />
                    </button>
                  </motion.span>
                );
              })}
            </AnimatePresence>
          </div>
        </>
      )}
    </div>
  );
}
