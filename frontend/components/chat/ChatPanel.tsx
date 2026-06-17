"use client";

import { AnimatePresence } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Memory as MemoryIcon, Plus, Send, Sparkles, Stop } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { postJSON } from "@/lib/api";
import { useChatStream } from "@/lib/streaming/useChatStream";
import { useChatModel } from "@/lib/useChatModel";

import { ChatHistory } from "./ChatHistory";
import { MessageBubble } from "./MessageBubble";
import { ModelPicker } from "./ModelPicker";

const EXAMPLE_POOL = [
  "Explain quantum entanglement simply",
  "Write a haiku about local AI",
  "Draft a polite out-of-office email",
  "Give me 5 dinner ideas with chicken",
  "Summarize the plot of Hamlet in 3 sentences",
  "Explain how HTTPS works to a 10-year-old",
  "Write a SQL query to find duplicate rows",
  "Brainstorm names for a cozy coffee shop",
  "Suggest a 20-minute bodyweight workout",
  "Turn rough notes into a tweet thread",
  "Explain the difference between TCP and UDP",
  "Write a strong cover-letter opening line",
  "Give me a regex to validate emails",
  "Plan a weekend itinerary for Kyoto",
  "Explain monads without the jargon",
  "What are good first steps to learn Rust?",
];

function pick<T>(arr: T[], n: number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

function EmptyState({ onPick, examples }: { onPick: (p: string) => void; examples: string[] }) {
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
        {examples.map((e) => (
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
  const { messages, streaming, error, sessionId, send, stop, newChat, loadSession } = useChatStream(model, options);
  const [input, setInput] = useState("");
  // Start with a deterministic slice (matches SSR → no hydration mismatch), then shuffle on the
  // client so each visit shows a fresh set.
  const [examples, setExamples] = useState<string[]>(() => EXAMPLE_POOL.slice(0, 4));
  useEffect(() => setExamples(pick(EXAMPLE_POOL, 4)), []);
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
  const pinnedRef = useRef(true);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Auto-follow the stream, but only while pinned to the bottom, and instantly while streaming
  // (re-issuing a smooth scroll on every token fights itself and yanks a user who scrolled up).
  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: streaming ? "auto" : "smooth" });
    }
  }, [messages, streaming]);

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
      <PanelHeader icon={Sparkles} title="Chat" subtitle="Local · private">
        <ModelPicker />
        {distillMsg && <span className="text-[11px] text-ink-soft">{distillMsg}</span>}
        <GlassButton
          onClick={distill}
          disabled={!sessionId || streaming || distilling}
          title="Distill this chat into long-term memory"
          className="h-8 gap-1.5 px-3 text-xs"
        >
          <MemoryIcon size={15} /> {distilling ? "Saving…" : "Save to memory"}
        </GlassButton>
        <ChatHistory currentId={sessionId} onLoad={loadSession} />
        <GlassButton onClick={newChat} className="h-8 gap-1.5 px-3 text-xs">
          <Plus size={15} /> New chat
        </GlassButton>
      </PanelHeader>

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 space-y-4 overflow-y-auto px-4 py-5">
        {messages.length === 0 ? (
          <EmptyState onPick={(p) => send(p)} examples={examples} />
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
      </div>
    </GlassPanel>
  );
}
