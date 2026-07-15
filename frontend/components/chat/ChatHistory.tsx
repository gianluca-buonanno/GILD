"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { GlassButton } from "@/components/glass/GlassButton";
import { History as HistoryIcon } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

type Session = {
  id: string;
  title: string;
  model: string | null;
  created_at: string;
  persona_id: string | null;
};
type Msg = { id: string; role: string; content: string };
type LoadedMsg = { id: string; role: "user" | "assistant"; content: string };

const MENU_W = 300;

/** Dropdown of past chat sessions; loading one replays its persisted messages into the view.
 *  Portaled to document.body (fixed) so it overlays everything and stays clickable. */
export function ChatHistory({
  currentId,
  onLoad,
}: {
  currentId: string | null;
  onLoad: (id: string, msgs: LoadedMsg[], personaId?: string | null) => void;
}) {
  const qc = useQueryClient();
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top: number; left: number } | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { data: sessions = [] } = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => getJSON<Session[]>("/api/m/chat/sessions"),
    enabled: open,
    staleTime: 0,
  });

  const place = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8));
    setRect({ top: r.bottom + 8, left });
  };
  const toggle = () => {
    if (open) {
      setOpen(false);
    } else {
      place();
      setOpen(true);
    }
  };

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
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", reflow);
    };
  }, [open]);

  const load = async (id: string, personaId: string | null) => {
    const msgs = await getJSON<Msg[]>(`/api/m/chat/sessions/${id}/messages`);
    onLoad(
      id,
      msgs.map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "assistant", content: m.content })),
      personaId,
    );
    setOpen(false);
  };
  const remove = async (id: string) => {
    await fetch(`${API_BASE}/api/m/chat/sessions/${id}`, { method: "DELETE" });
    qc.invalidateQueries({ queryKey: ["chat-sessions"] });
  };

  return (
    <div ref={triggerRef} className="inline-flex">
      <GlassButton onClick={toggle} className="h-8 gap-1.5 px-3 text-xs" title="Chat history">
        <HistoryIcon size={15} /> History
      </GlassButton>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && rect && (
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={SNAPPY}
                className="fixed z-[9999] flex max-h-[70vh] w-[300px] flex-col overflow-hidden rounded-2xl border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)]"
                style={{
                  top: rect.top,
                  left: rect.left,
                  background: "var(--glass-fill-strong)",
                  backdropFilter: "blur(14px)",
                  WebkitBackdropFilter: "blur(14px)",
                }}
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
                      <button onClick={() => load(s.id, s.persona_id)} className="min-w-0 flex-1 text-left">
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
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
