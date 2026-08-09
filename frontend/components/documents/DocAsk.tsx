"use client";

import { useRef, useState } from "react";

import { ActionPill, SpeakToggle } from "@/components/chat/ChatActions";
import { CopyButton } from "@/components/chat/CopyButton";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Plus, Refresh, Research as SearchIcon, Send, Stop } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { EmptyState } from "@/components/shell/EmptyState";
import { useDocAsk, type AskSource } from "@/lib/streaming/useDocAsk";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";

function OriginPill({ origin }: { origin: string }) {
  const authored = origin === "authored";
  return (
    <span
      className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide"
      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
    >
      {authored ? "doc" : "file"}
    </span>
  );
}

/** Ask a question grounded in the whole workspace; answers cite [n] sources you can click to open. */
export function DocAsk({ onJump }: { onJump: (s: AskSource) => void }) {
  const ask = useDocAsk();
  const speech = useSpeech();
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);
  useAutoSpeak(ask.answer, ask.asking, speech);

  const submit = () => {
    const q = query.trim();
    if (!q) return;
    setLastQuery(q);
    ask.ask(q);
  };
  const newQuestion = () => {
    speech.cancel();
    ask.reset();
    setQuery("");
    taRef.current?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {!ask.answer && !ask.asking && (
          <EmptyState
            icon={SearchIcon}
            title="Ask your documents"
            subtitle="Ask anything — answers are grounded in your authored docs and imported files, with citations you can click to open. 100% local."
          />
        )}
        {ask.error && (
          <div className="rounded-xl px-4 py-2 text-sm" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
            {ask.error}
          </div>
        )}
        {(ask.answer || ask.asking) && (
          <div className="tile p-4 text-[15px] leading-relaxed text-ink">
            {ask.answer ? <Markdown content={ask.answer} /> : <span className="text-ink-soft">Searching your documents…</span>}
          </div>
        )}
        {ask.sources.length > 0 && (
          <div className="tile p-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Sources</div>
            <ol className="space-y-1">
              {ask.sources.map((s) => (
                <li key={s.n}>
                  <button
                    onClick={() => onJump(s)}
                    className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-[var(--accent-soft)]"
                    title={s.excerpt || s.path || s.title}
                  >
                    <span className="mt-0.5 shrink-0 text-[12px] font-semibold text-accent">[{s.n}]</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] text-ink">{s.title}</span>
                        <OriginPill origin={s.origin} />
                      </span>
                      {s.excerpt && <span className="mt-0.5 line-clamp-2 block text-[11px] text-ink-soft">{s.excerpt}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        <ControlDeck
          className="mb-2"
          items={[
            ...(ask.answer && lastQuery && !ask.asking
              ? [
                  {
                    key: "regenerate",
                    group: "action" as const,
                    keep: 100,
                    node: (
                      <ActionPill onClick={() => ask.ask(lastQuery)} title="Re-ask the last question">
                        <Refresh size={13} /> Regenerate
                      </ActionPill>
                    ),
                  },
                  {
                    key: "copy",
                    group: "action" as const,
                    keep: 50,
                    node: <CopyButton text={ask.answer} variant="pill" label="Copy answer" />,
                  },
                  {
                    key: "new",
                    group: "action" as const,
                    keep: 90,
                    node: (
                      <ActionPill onClick={newQuestion} title="Clear and start a new question">
                        <Plus size={13} /> New question
                      </ActionPill>
                    ),
                  },
                ]
              : []),
            { key: "speak", group: "action", keep: 30, node: <SpeakToggle speech={speech} /> },
          ]}
        />
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            ref={taRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="Ask your documents…"
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <MicButton onText={(t) => setQuery((p) => (p ? `${p} ${t}` : t))} />
          {ask.asking ? (
            <GlassButton accent onClick={ask.stop} aria-label="Stop">
              <Stop />
            </GlassButton>
          ) : (
            <GlassButton accent onClick={submit} disabled={!query.trim()} aria-label="Ask">
              <Send />
            </GlassButton>
          )}
        </div>
        <p className="px-2 pt-1.5 text-center text-[11px] text-ink-soft/60">
          Grounded in your documents · cited · 100% local
        </p>
      </div>
    </div>
  );
}
