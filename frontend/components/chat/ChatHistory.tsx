"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { History as HistoryIcon } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

type Session = { id: string; title: string; model: string | null; created_at: string };
type Msg = { id: string; role: string; content: string };
type LoadedMsg = { id: string; role: "user" | "assistant"; content: string };

/** Dropdown of past chat sessions; loading one replays its persisted messages into the view. */
export function ChatHistory({
  currentId,
  onLoad,
}: {
  currentId: string | null;
  onLoad: (id: string, msgs: LoadedMsg[]) => void;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data: sessions = [] } = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => getJSON<Session[]>("/api/m/chat/sessions"),
    enabled: open, // fetch fresh each time the dropdown opens
    staleTime: 0,
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const load = async (id: string) => {
    const msgs = await getJSON<Msg[]>(`/api/m/chat/sessions/${id}/messages`);
    onLoad(
      id,
      msgs.map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "assistant", content: m.content })),
    );
    setOpen(false);
  };
  const remove = async (id: string) => {
    await fetch(`${API_BASE}/api/m/chat/sessions/${id}`, { method: "DELETE" });
    qc.invalidateQueries({ queryKey: ["chat-sessions"] });
  };

  return (
    <div className="relative" ref={ref}>
      <GlassButton onClick={() => setOpen((o) => !o)} className="h-8 gap-1.5 px-3 text-xs" title="Chat history">
        <HistoryIcon size={15} /> History
      </GlassButton>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={SNAPPY}
            className="glass absolute right-0 top-[calc(100%+8px)] z-30 flex max-h-[70vh] w-[300px] flex-col overflow-hidden rounded-2xl"
          >
            <div className="border-b border-[var(--glass-stroke)] px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
              Chat history
            </div>
            <div className="flex-1 overflow-y-auto p-1.5">
              {sessions.length === 0 && (
                <p className="px-2 py-4 text-center text-xs text-ink-soft">No past chats yet.</p>
              )}
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="group flex items-center gap-1 rounded-xl px-2 py-1.5"
                  style={s.id === currentId ? { background: "var(--accent-soft)" } : undefined}
                >
                  <button onClick={() => load(s.id)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[13px] text-ink">{s.title || "Untitled chat"}</span>
                    <span className="block text-[10px] text-ink-soft">
                      {s.created_at?.slice(0, 16).replace("T", " ")}
                    </span>
                  </button>
                  <IconButton onClick={() => remove(s.id)} aria-label="Delete chat">
                    ✕
                  </IconButton>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
