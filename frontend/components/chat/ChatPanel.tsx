"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Memory as MemoryIcon, Plus, Send, Sparkles, Stop } from "@/components/icons";
import { postJSON } from "@/lib/api";
import { useChatStream } from "@/lib/streaming/useChatStream";
import { useChatModel } from "@/lib/useChatModel";

import { MessageBubble } from "./MessageBubble";
import { ModelPicker } from "./ModelPicker";

const EXAMPLES = [
  "Explain quantum entanglement simply",
  "Write a haiku about local AI",
  "Draft a polite out-of-office email",
  "Give me 5 dinner ideas with chicken",
];

function EmptyState({ onPick }: { onPick: (p: string) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-4 text-center">
      <div
        className="grid h-16 w-16 place-items-center rounded-3xl text-white shadow-[var(--shadow-soft)]"
        style={{ background: "var(--bubble-user)" }}
      >
        <Sparkles size={30} />
      </div>
      <div>
        <h2 className="text-xl font-semibold text-ink">Welcome to GILD</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Your local, private AI workspace. Nothing leaves this machine.
        </p>
      </div>
      <div className="grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
        {EXAMPLES.map((e) => (
          <button
            key={e}
            onClick={() => onPick(e)}
            className="tile px-4 py-3 text-left text-sm text-ink transition-transform hover:-translate-y-0.5"
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ChatPanel() {
  const { model, options } = useChatModel();
  const { messages, streaming, error, sessionId, send, stop, newChat } = useChatStream(model, options);
  const [input, setInput] = useState("");
  const [distillMsg, setDistillMsg] = useState<string | null>(null);
  const [distilling, setDistilling] = useState(false);

  const distill = async () => {
    if (!sessionId || distilling || streaming) return;
    setDistilling(true);
    setDistillMsg(null);
    try {
      const created = await postJSON<unknown[]>("/api/m/memory/distill", { session_id: sessionId });
      setDistillMsg(created.length ? `Saved ${created.length} to memory` : "Nothing new to save");
    } catch {
      setDistillMsg("Distill failed");
    } finally {
      setDistilling(false);
      window.setTimeout(() => setDistillMsg(null), 3000);
    }
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // Auto-grow the textarea.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, [input]);

  const submit = () => {
    const v = input.trim();
    if (!v || streaming) return;
    setInput("");
    send(v);
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-4 py-3">
        <Sparkles className="text-accent" />
        <h1 className="text-sm font-semibold text-ink">Chat</h1>
        <ModelPicker />
        <div className="ml-auto flex items-center gap-2">
          {distillMsg && <span className="text-[11px] text-ink-soft">{distillMsg}</span>}
          <button
            onClick={distill}
            disabled={!sessionId || streaming || distilling}
            title="Distill this chat into long-term memory"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink disabled:opacity-40"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            <MemoryIcon size={15} /> {distilling ? "Saving…" : "Save to memory"}
          </button>
          <button
            onClick={newChat}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            <Plus size={15} /> New chat
          </button>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-5">
        {messages.length === 0 ? (
          <EmptyState onPick={(p) => send(p)} />
        ) : (
          <AnimatePresence initial={false}>
            {messages.map((m, i) => (
              <MessageBubble
                key={m.id}
                m={m}
                streaming={streaming && i === messages.length - 1}
              />
            ))}
          </AnimatePresence>
        )}
        {error && (
          <div className="mx-auto w-fit rounded-full bg-rose-500/15 px-4 py-2 text-sm text-rose-300">
            {error}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            ref={taRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="Message GILD…"
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          {streaming ? (
            <GlassButton accent onClick={stop} aria-label="Stop generating">
              <Stop />
            </GlassButton>
          ) : (
            <GlassButton accent onClick={submit} disabled={!input.trim()} aria-label="Send">
              <Send />
            </GlassButton>
          )}
        </div>
        <p className="px-2 pt-1.5 text-center text-[11px] text-ink-soft/60">
          Local · private · Enter to send · Shift+Enter for newline
        </p>
      </div>
    </GlassPanel>
  );
}
