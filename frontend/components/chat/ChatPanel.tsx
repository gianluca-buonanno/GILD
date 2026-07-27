"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { GildMark } from "@/components/brand/GildMark";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Memory as MemoryIcon, Plus, Send, Stop } from "@/components/icons";
import { SelectionRemember } from "@/components/memory/SelectionRemember";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";
import { useChatStream } from "@/lib/streaming/useChatStream";
import { useChatModel } from "@/lib/useChatModel";
import { useSpeech } from "@/lib/voice/useSpeech";
import { useUI } from "@/store/ui";

import { ActionPill, ChatActions, SpeakToggle } from "./ChatActions";
import { MicButton } from "./MicButton";
import { ModeSwitch, type ChatMode } from "./ModeSwitch";
import { CompareMode } from "./modes/CompareMode";
import { ResearchMode } from "./modes/ResearchMode";

import { ChatHistory } from "./ChatHistory";
import { MessageBubble } from "./MessageBubble";
import { ModelPicker } from "./ModelPicker";
import { PersonaPicker } from "./PersonaPicker";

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
        <GildMark size={34} />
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
  const {
    messages,
    streaming,
    error,
    sessionId,
    queue,
    queuePaused,
    personaId,
    remember,
    send,
    interject,
    removeQueued,
    resumeQueue,
    stop,
    newChat,
    loadSession,
    regenerate,
    setPersona,
    setRemember,
  } = useChatStream(model, options);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>("chat"); // Chat / Deep Research / Compare, one surface
  const [regenMenu, setRegenMenu] = useState(false);
  const regenMenuRef = useRef<HTMLDivElement>(null); // the Regenerate/▾ button group
  const regenPopRef = useRef<HTMLDivElement>(null); // the portaled menu
  const [regenRect, setRegenRect] = useState<{ bottom: number; left: number } | null>(null);
  // Persisted prefs (persona/remember) only apply after mount, so the first client render matches
  // the static-export HTML (defaults) — avoids a hydration mismatch + flash.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Bring the brand mark alive while GILD works: "thinking" before the first token, "executing"
  // while it streams. The always-visible sidebar mark reads this global state.
  const setAiState = useUI((s) => s.setAiState);
  useEffect(() => {
    if (!streaming) {
      setAiState("idle");
      return;
    }
    const last = messages[messages.length - 1];
    setAiState(last?.role === "assistant" && (last.content?.length ?? 0) > 0 ? "executing" : "thinking");
  }, [streaming, messages, setAiState]);
  useEffect(() => () => setAiState("idle"), [setAiState]); // reset when leaving Chat

  // Anchor the regenerate menu ABOVE the button, centered — via a portal so it overlays cleanly.
  const placeRegen = () => {
    const r = regenMenuRef.current?.getBoundingClientRect();
    if (!r) return;
    setRegenRect({
      bottom: window.innerHeight - r.top + 8,
      left: Math.max(90, Math.min(r.left + r.width / 2, window.innerWidth - 90)),
    });
  };
  // Start with a deterministic slice (matches SSR → no hydration mismatch), then shuffle on the
  // client so each visit shows a fresh set.
  const [examples, setExamples] = useState<string[]>(() => EXAMPLE_POOL.slice(0, 4));
  useEffect(() => setExamples(pick(EXAMPLE_POOL, 4)), []);
  const [distillMsg, setDistillMsg] = useState<string | null>(null);
  const [distilling, setDistilling] = useState(false);

  // ── voice: push-to-talk mic + spoken replies (all local) ──────────────────
  const speech = useSpeech();
  const lastSpokenRef = useRef<string | null>(null);
  const dictate = (text: string) => {
    setInput((p) => (p ? `${p} ${text}` : text));
    taRef.current?.focus();
  };

  // Speak each assistant reply once it finishes streaming (when "Speak" is on). Toggling Speak on
  // reads the current answer; toggling off resets so re-enabling reads it again.
  useEffect(() => {
    if (!speech.enabled) {
      lastSpokenRef.current = null;
      return;
    }
    if (streaming) return;
    const l = messages[messages.length - 1];
    if (l && l.role === "assistant" && l.id !== lastSpokenRef.current && (l.content ?? "").trim()) {
      lastSpokenRef.current = l.id;
      speech.speak(l.content);
    }
  }, [streaming, messages, speech.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Close the regenerate-modifier menu on outside click / Escape; reposition on resize.
  useEffect(() => {
    if (!regenMenu) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (regenMenuRef.current?.contains(t) || regenPopRef.current?.contains(t)) return;
      setRegenMenu(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setRegenMenu(false);
    const reflow = () => placeRegen();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", reflow);
    return () => {
      window.removeEventListener("resize", reflow);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [regenMenu]);

  // Send always works: it streams immediately when idle, or QUEUES while an answer streams.
  const submit = () => {
    const v = input.trim();
    if (!v) return;
    speech.cancel();
    setInput("");
    send(v);
  };

  const doInterject = () => {
    const v = input.trim();
    if (!v) return;
    speech.cancel();
    setInput("");
    interject(v);
  };

  const last = messages[messages.length - 1];
  const canRegenerate = !streaming && !!sessionId && !!last;
  const isAssistantLast = last?.role === "assistant";
  const regenLabel = isAssistantLast ? "↻ Regenerate" : "↻ Retry";
  const REGEN_MODS: { key: string; label: string }[] = [
    { key: "shorter", label: "Shorter" },
    { key: "longer", label: "Longer" },
    { key: "simpler", label: "Simpler" },
    { key: "formal", label: "More formal" },
    { key: "detail", label: "More detail" },
  ];

  // The Chat tab hosts three modes; the toggle lives in each mode's bottom control deck.
  const switcher = <ModeSwitch mode={mode} onChange={setMode} className="mb-2" />;
  if (mode === "research")
    return (
      <GlassPanel className="flex h-full flex-col overflow-hidden">
        <ResearchMode switcher={switcher} />
      </GlassPanel>
    );
  if (mode === "compare")
    return (
      <GlassPanel className="flex h-full flex-col overflow-hidden">
        <CompareMode switcher={switcher} />
      </GlassPanel>
    );

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={GildMark} title="Chat" subtitle="Local · private">
        <ModelPicker />
        <PersonaPicker value={mounted ? personaId : "persona-default"} onChange={setPersona} />
        <button
          onClick={() => setRemember(!remember)}
          title="Memory-aware chat: recall relevant memories about you and learn new facts automatically"
          className="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors"
          style={
            mounted && remember
              ? { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)" }
              : { borderColor: "var(--glass-stroke)", color: "var(--text-secondary)" }
          }
        >
          Remember{mounted && remember ? " · on" : ""}
        </button>
        {distillMsg && <span className="text-[11px] text-ink-soft">{distillMsg}</span>}
        <GlassButton
          onClick={distill}
          disabled={!sessionId || streaming || distilling}
          title="Distill this chat into long-term memory now"
          className="h-8 gap-1.5 px-3 text-xs"
        >
          <MemoryIcon size={15} /> {distilling ? "Saving…" : "Save to memory"}
        </GlassButton>
        <ChatHistory currentId={sessionId} onLoad={loadSession} />
      </PanelHeader>

      <SelectionRemember scopeRef={scrollRef} source="chat" />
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
                state={
                  streaming && i === messages.length - 1
                    ? (m.content?.length ?? 0) > 0
                      ? "executing"
                      : "thinking"
                    : "idle"
                }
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
        {queue.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-ink-soft">Up next:</span>
            {queue.map((q, i) => (
              <span
                key={q.id}
                className="flex max-w-[260px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-ink"
                style={{ background: "var(--accent-soft)" }}
                title={q.text}
              >
                <span className="text-[10px] text-ink-soft">{i + 1}</span>
                <span className="truncate">{q.text}</span>
                <button
                  onClick={() => removeQueued(q.id)}
                  className="text-ink-soft hover:text-[var(--danger)]"
                  aria-label="Remove from queue"
                >
                  ✕
                </button>
              </span>
            ))}
            {queuePaused && !streaming && (
              <button
                onClick={resumeQueue}
                className="rounded-full border px-2.5 py-1 text-[12px]"
                style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
              >
                ▶ Resume queue
              </button>
            )}
          </div>
        )}
        {switcher}
        {mounted && (
          <ChatActions className="mb-2">
            {canRegenerate && (
              <div ref={regenMenuRef} className="relative inline-flex items-center">
                <button
                  onClick={() => {
                    setRegenMenu(false);
                    regenerate();
                  }}
                  className={`inline-flex items-center border border-[var(--glass-stroke)] px-3 py-1 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-ink ${isAssistantLast ? "rounded-l-full border-r-0" : "rounded-full"}`}
                  title={isAssistantLast ? "Delete this answer and generate a new one" : "Retry — generate an answer for your last message"}
                >
                  {regenLabel}
                </button>
                {isAssistantLast && (
                  <button
                    onClick={() => {
                      if (regenMenu) setRegenMenu(false);
                      else {
                        placeRegen();
                        setRegenMenu(true);
                      }
                    }}
                    className="rounded-r-full border border-[var(--glass-stroke)] px-2 py-1 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-ink"
                    title="Regenerate with a different style"
                    aria-label="Regenerate options"
                  >
                    ▾
                  </button>
                )}
              </div>
            )}
            {isAssistantLast && !streaming && (
              <ActionPill onClick={() => taRef.current?.focus()} title="Continue the conversation">
                ↳ Follow up
              </ActionPill>
            )}
            <ActionPill onClick={newChat} title="Start a new chat">
              <Plus size={13} /> New chat
            </ActionPill>
            <SpeakToggle speech={speech} mounted={mounted} />
          </ChatActions>
        )}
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
            placeholder={streaming ? "Type the next message — Enter queues it…" : "Message GILD…"}
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <MicButton onText={dictate} />
          {streaming && (
            <GlassButton
              onClick={doInterject}
              disabled={!input.trim()}
              aria-label="Interject"
              title="Interject: stop the current answer and send this right now (the partial answer is kept)"
              className="h-10 px-3 text-[13px]"
            >
              ↪ Interject
            </GlassButton>
          )}
          {streaming && (
            <GlassButton onClick={stop} aria-label="Stop generating" title="Stop (pauses the queue)">
              <Stop />
            </GlassButton>
          )}
          <GlassButton
            accent
            onClick={submit}
            disabled={!input.trim()}
            aria-label={streaming ? "Add to queue" : "Send"}
            title={streaming ? "Add to queue — sends automatically after this answer" : "Send"}
          >
            <Send />
          </GlassButton>
        </div>
      </div>

      {/* Regenerate-modifier menu — portaled + fixed above the button so it overlays cleanly and
          the frosted backdrop actually blurs the text behind it (readable), instead of clipping. */}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {regenMenu && isAssistantLast && regenRect && (
              <motion.div
                ref={regenPopRef}
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={SNAPPY}
                className="fixed z-[9999] -translate-x-1/2 rounded-xl border border-[var(--glass-stroke)] p-1 shadow-[var(--shadow-soft)]"
                style={{
                  bottom: regenRect.bottom,
                  left: regenRect.left,
                  background: "var(--glass-fill-strong)",
                  backdropFilter: "blur(16px)",
                  WebkitBackdropFilter: "blur(16px)",
                }}
              >
                {REGEN_MODS.map((m) => (
                  <button
                    key={m.key}
                    onClick={() => {
                      setRegenMenu(false);
                      regenerate(m.key);
                    }}
                    className="block w-full whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-[12.5px] text-ink hover:bg-[var(--accent-soft)]"
                  >
                    {m.label}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </GlassPanel>
  );
}
