"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { GildMark } from "@/components/brand/GildMark";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { ChevronDown, FileIcon, Interject, Paperclip, Plus, Queue as QueueIcon, Refresh, Send, Stop } from "@/components/icons";
import { SelectionRemember } from "@/components/memory/SelectionRemember";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";
import { useChatStream } from "@/lib/streaming/useChatStream";
import { useAttachments } from "@/lib/useAttachments";
import { useChatModel } from "@/lib/useChatModel";
import { useSpeech } from "@/lib/voice/useSpeech";
import { useUI } from "@/store/ui";

import { AttachBar } from "./AttachBar";
import { ActionPill, SpeakToggle } from "./ChatActions";
import { MicButton } from "./MicButton";
import { ModeSwitch, type ChatMode } from "./ModeSwitch";
import { QueueBar } from "./QueueBar";
import { CompareMode } from "./modes/CompareMode";
import { ResearchMode } from "./modes/ResearchMode";
import { ScreenSagePanel } from "@/components/vision/ScreenSagePanel";

import { ChatHistory } from "./ChatHistory";
import { MessageBubble } from "./MessageBubble";
import { SessionSettings } from "./SessionSettings";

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
    sources,
    queue,
    queuePaused,
    personaId,
    remember,
    send,
    interject,
    enqueue,
    removeQueued,
    editQueued,
    moveQueued,
    clearQueue,
    pauseQueue,
    resumeQueue,
    stop,
    newChat,
    loadSession,
    adoptSession,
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

  // ── attached files: chat with a document (scoped RAG over the Documents index) ──
  const attach = useAttachments(sessionId, adoptSession);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0); // child enter/leave events would otherwise flicker the overlay

  // Imports land in the Workspace by default; each chip can be flipped to chat-only afterwards.
  const takeFiles = (list: FileList | null | undefined) => {
    const files = Array.from(list ?? []);
    if (files.length) void attach.upload(files, true);
  };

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

  // Explicitly stack a message instead of sending it — available whether or not GILD is busy.
  const queueIt = () => {
    const v = input.trim();
    if (!v) return;
    setInput("");
    enqueue(v);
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
  const regenLabel = isAssistantLast ? "Regenerate" : "Retry";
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
  if (mode === "screen")
    return (
      <GlassPanel className="flex h-full flex-col overflow-hidden">
        <ScreenSagePanel switcher={switcher} />
      </GlassPanel>
    );

  return (
    <GlassPanel
      className="relative flex h-full flex-col overflow-hidden"
      onDragEnter={(e: React.DragEvent) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(e: React.DragEvent) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e: React.DragEvent) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        takeFiles(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div
          className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-2xl border-2 border-dashed"
          style={{ borderColor: "var(--accent)", background: "var(--accent-soft)" }}
        >
          <span className="flex items-center gap-2 text-[14px] font-medium text-ink">
            <FileIcon size={18} /> Drop files to chat about them
          </span>
        </div>
      )}
      <PanelHeader icon={GildMark} title="Chat" subtitle="Local · private" />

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
        {sources.length > 0 && (
          <div className="ml-11 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-soft">
            <span>Answered from</span>
            {sources.map((s) => (
              <span
                key={`${s.n}-${s.chunk_id ?? s.title}`}
                className="rounded-full px-2 py-0.5 text-ink"
                style={{ background: "var(--accent-soft)" }}
                title={`Cited as [${s.n}]`}
              >
                [{s.n}] {s.title}
              </span>
            ))}
          </div>
        )}
        {error && (
          <div className="mx-auto w-fit rounded-full bg-rose-500/15 px-4 py-2 text-sm text-rose-300">
            {error}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        <QueueBar
          queue={queue}
          paused={queuePaused}
          streaming={streaming}
          onRemove={removeQueued}
          onEdit={editQueued}
          onMove={moveQueued}
          onClear={clearQueue}
          onPause={pauseQueue}
          onResume={resumeQueue}
        />
        <AttachBar
          items={attach.items}
          rejected={attach.rejected}
          onRemove={attach.remove}
          onSetSaved={attach.setSaved}
          onDismissRejected={attach.dismissRejected}
        />
        {switcher}
        {/* The deck itself renders on the server so the layout doesn't shift after hydration;
            only the values that come from persisted prefs are gated on `mounted`. */}
        <ControlDeck
          className="mb-2"
          items={[
              {
                // Model + persona + memory, behind one chip. Four separate controls here were the
                // bulk of the deck's clutter.
                key: "session",
                group: "config",
                keep: 80,
                node: (
                  <SessionSettings
                    personaId={personaId}
                    onPersona={setPersona}
                    remember={remember}
                    onRemember={setRemember}
                    onDistill={distill}
                    distilling={distilling}
                    canDistill={!!sessionId && !streaming && !distilling}
                    distillMsg={distillMsg}
                    mounted={mounted}
                  />
                ),
              },
              {
                key: "history",
                group: "config",
                keep: 60,
                node: <ChatHistory currentId={sessionId} onLoad={loadSession} />,
              },
              ...(canRegenerate
                ? [
                    {
                      key: "regenerate",
                      group: "action" as const,
                      keep: 100,
                      node: (
                        <div ref={regenMenuRef} className="relative inline-flex items-center">
                          <button
                            onClick={() => {
                              setRegenMenu(false);
                              regenerate();
                            }}
                            className={`inline-flex items-center gap-1.5 border border-[var(--glass-stroke)] px-3 py-1 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-ink ${isAssistantLast ? "rounded-l-full border-r-0" : "rounded-full"}`}
                            title={isAssistantLast ? "Delete this answer and generate a new one" : "Retry — generate an answer for your last message"}
                          >
                            <Refresh size={13} /> {regenLabel}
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
                              className="grid place-items-center rounded-r-full border border-[var(--glass-stroke)] px-1.5 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-ink"
                              title="Regenerate with a different style"
                              aria-label="Regenerate options"
                            >
                              <ChevronDown size={13} />
                            </button>
                          )}
                        </div>
                      ),
                    },
                  ]
                : []),
              {
                key: "new",
                group: "action",
                keep: 90,
                node: (
                  <ActionPill onClick={newChat} title="Start a new chat">
                    <Plus size={13} /> New chat
                  </ActionPill>
                ),
              },
              {
                key: "speak",
                group: "action",
                keep: 40,
                // SpeakToggle renders null where speech synthesis is unsupported; the deck
                // measures that as zero width, so it costs nothing to always list it.
                node: <SpeakToggle speech={speech} />,
              },
            ]}
        />
        <div className="tile flex items-end gap-2 p-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              takeFiles(e.target.files);
              e.target.value = ""; // let the same file be picked again after removal
            }}
          />
          <GlassButton
            onClick={() => fileRef.current?.click()}
            disabled={attach.busy}
            aria-label="Attach files"
            title="Attach files — PDFs, Word, Excel, PowerPoint, text, images and more. You can also drag them in or paste them."
          >
            <Paperclip />
          </GlassButton>
          <textarea
            ref={taRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData?.files?.length) {
                e.preventDefault();
                takeFiles(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={
              streaming
                ? "Type the next message — Enter queues it…"
                : attach.items.length
                  ? "Ask about the attached files…"
                  : "Message GILD…"
            }
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <MicButton onText={dictate} />
          <GlassButton
            onClick={queueIt}
            disabled={!input.trim()}
            aria-label="Add to queue"
            title="Queue this message — it runs after everything already queued"
          >
            <QueueIcon />
          </GlassButton>
          {streaming && (
            <GlassButton
              onClick={doInterject}
              disabled={!input.trim()}
              aria-label="Interject"
              title="Interject: stop the current answer and send this right now (the partial answer is kept)"
              className="h-10 px-3 text-[13px]"
            >
              <Interject size={15} /> Interject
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
