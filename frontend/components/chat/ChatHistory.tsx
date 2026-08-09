"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { createPortal } from "react-dom";

import { GlassButton } from "@/components/glass/GlassButton";
import { Close, History as HistoryIcon } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { PopoverPanel, PopoverTitle, useAnchoredPopover } from "@/components/shell/Popover";
import { API_BASE, getJSON } from "@/lib/api";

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
 *  Lives in the bottom ControlDeck, so it opens upward via the shared anchored popover. */
export function ChatHistory({
  currentId,
  onLoad,
}: {
  currentId: string | null;
  onLoad: (id: string, msgs: LoadedMsg[], personaId?: string | null) => void;
}) {
  const qc = useQueryClient();
  const { triggerRef, menuRef, open, rect, mounted, toggle, setOpen } = useAnchoredPopover({
    width: MENU_W,
    align: "right",
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => getJSON<Session[]>("/api/m/chat/sessions"),
    enabled: open,
    staleTime: 0,
  });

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
              <PopoverPanel rect={rect} panelRef={menuRef} width={MENU_W}>
                <PopoverTitle>Chat history</PopoverTitle>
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
                        <Close size={13} />
                      </IconButton>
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
