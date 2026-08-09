"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ActionPill, SpeakToggle } from "@/components/chat/ChatActions";
import { CopyButton } from "@/components/chat/CopyButton";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { History as HistoryIcon, Plus, Refresh, Research as ResearchIcon, Send, Stop } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { EmptyState } from "@/components/shell/EmptyState";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { PopoverPanel, PopoverTitle, useAnchoredPopover } from "@/components/shell/Popover";
import { getJSON } from "@/lib/api";
import { type RTurn, useResearch } from "@/lib/streaming/useResearch";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";

type SessionMeta = {
  id: string;
  title: string;
  turns: number;
  status: string;
  last_run_id: string;
  created_at: string;
};

const RUNS_MENU_W = 288;

/** Past research threads. Lives in the deck, so it opens upward via the shared popover — the
 *  old `absolute top-full` version would have rendered off the bottom of the window. */
function RunsMenu({
  sessions,
  onOpen,
}: {
  sessions: SessionMeta[];
  onOpen: (s: SessionMeta) => void;
}) {
  const { triggerRef, menuRef, open, rect, mounted, toggle, close } = useAnchoredPopover({
    width: RUNS_MENU_W,
    align: "right",
  });

  return (
    <div ref={triggerRef} className="inline-flex">
      <GlassButton onClick={toggle} className="h-8 gap-1.5 px-3 text-xs" title="Past research threads">
        <HistoryIcon size={15} /> Runs{sessions.length ? ` · ${sessions.length}` : ""}
      </GlassButton>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && rect && (
              <PopoverPanel rect={rect} panelRef={menuRef} width={RUNS_MENU_W}>
                <PopoverTitle>Research threads</PopoverTitle>
                <div className="flex-1 overflow-y-auto p-1.5">
                  {sessions.length === 0 && (
                    <p className="px-2 py-3 text-center text-[12px] text-ink-soft">No runs yet.</p>
                  )}
                  {sessions.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        close();
                        onOpen(s);
                      }}
                      className="flex w-full items-center gap-1 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--accent-soft)]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="text-[10px] text-ink-soft">
                          {s.status}
                          {s.turns > 1 ? ` · ${s.turns} questions` : ""}
                        </span>
                        <span className="block truncate text-[13px] text-ink">{s.title}</span>
                      </span>
                    </button>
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

/** One question in the thread: the ask, the steps taken, and the cited report. */
function Turn({
  turn,
  live,
  offline,
  onResume,
}: {
  turn: RTurn;
  live: boolean;
  offline: boolean;
  onResume: (t: RTurn) => void;
}) {
  const stalled = turn.status === "interrupted" || turn.status === "error";
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <div
          className="max-w-[80%] rounded-3xl rounded-br-md px-4 py-2.5 text-[15px] leading-relaxed text-white shadow-[var(--shadow-soft)]"
          style={{ background: "var(--bubble-user)" }}
        >
          {turn.query}
        </div>
      </div>
      {turn.steps.length > 0 && (
        <div className="tile space-y-1 p-3">
          {turn.steps.map((s, i) => (
            <div key={i} className="flex items-center gap-2 text-[13px]">
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
                style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
              >
                {s.kind}
              </span>
              <span className="text-ink">{s.title}</span>
              {live && i === turn.steps.length - 1 && <span className="text-[11px] text-ink-soft">…</span>}
            </div>
          ))}
        </div>
      )}
      {turn.report && (
        <div className="group tile space-y-2 p-4 text-[15px] leading-relaxed text-ink">
          <Markdown content={turn.report} />
          {!live && (
            <div className="flex justify-end opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
              <CopyButton text={turn.report} label="Copy report" />
            </div>
          )}
        </div>
      )}
      {stalled && !live && (
        <div className="flex items-center gap-2 text-[12px] text-ink-soft">
          <span>This turn {turn.status === "error" ? "failed" : "was interrupted"}.</span>
          <button
            onClick={() => onResume(turn)}
            disabled={offline || !turn.runId}
            className="rounded-full px-2.5 py-0.5 text-[11px] disabled:opacity-40"
            style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
            title="Resume from the last checkpoint"
          >
            Resume
          </button>
        </div>
      )}
    </div>
  );
}

/** Deep Research mode of the Chat tab: multi-step, cited, resumable, threaded web research. */
export function ResearchMode({ switcher }: { switcher: ReactNode }) {
  const qc = useQueryClient();
  const { data: sessions = [] } = useQuery({
    queryKey: ["research-runs"],
    queryFn: () => getJSON<SessionMeta[]>("/api/m/research/list"),
  });
  const { data: net } = useQuery({ queryKey: ["network"], queryFn: () => getJSON<{ offline: boolean }>("/api/kernel/network") });
  const offline = !!net?.offline;
  const r = useResearch();
  const speech = useSpeech();
  const [query, setQuery] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const last = r.turns[r.turns.length - 1];
  useAutoSpeak(last?.report ?? "", r.running, speech);

  // Follow the thread as turns and tokens arrive.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: r.running ? "auto" : "smooth" });
  }, [r.turns, r.running]);

  const start = async () => {
    const q = query.trim();
    if (!q || r.running || offline) return;
    setQuery(""); // clear the box the moment the run starts (matches Chat)
    await r.run(q);
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };
  const regenerate = async () => {
    if (!last || r.running || offline) return;
    await r.resume(last); // re-synthesizes in place from the sources already gathered
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };
  const newResearch = () => {
    speech.cancel();
    r.newSession();
    setQuery("");
    taRef.current?.focus();
  };
  const openSession = async (s: SessionMeta) => {
    speech.cancel();
    if (s.status === "running") {
      await r.reconnect(s.id, s.last_run_id);
      return;
    }
    await r.openSession(s.id);
  };
  const doResume = async (t: RTurn) => {
    if (offline) return;
    await r.resume(t);
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };

  return (
    <>
      <PanelHeader icon={ResearchIcon} title="Deep Research" subtitle="Multi-step · cited · searches the web" />

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {r.turns.length === 0 && (
          <EmptyState
            icon={ResearchIcon}
            title="Deep Research"
            subtitle="Ask a question — GILD searches the web, reads sources, and writes a cited report. Follow-ups continue the same thread."
          />
        )}
        {r.turns.map((t, i) => (
          <Turn
            key={t.id}
            turn={t}
            live={r.running && i === r.turns.length - 1}
            offline={offline}
            onResume={doResume}
          />
        ))}
        {r.error && <div className="rounded-full bg-rose-500/15 px-4 py-2 text-sm text-rose-300">{r.error}</div>}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        {switcher}
        <ControlDeck
          className="mb-2"
          items={[
            {
              key: "runs",
              group: "config",
              keep: 60,
              node: <RunsMenu sessions={sessions} onOpen={openSession} />,
            },
            ...(last?.report && !offline && !r.running
              ? [
                  {
                    key: "regenerate",
                    group: "action" as const,
                    keep: 100,
                    node: (
                      <ActionPill
                        onClick={regenerate}
                        title="Re-synthesize this report from the sources already gathered"
                      >
                        <Refresh size={13} /> Regenerate
                      </ActionPill>
                    ),
                  },
                ]
              : []),
            ...(last?.report && !r.running
              ? [
                  {
                    key: "copy",
                    group: "action" as const,
                    keep: 50,
                    node: <CopyButton text={last.report} variant="pill" label="Copy report" />,
                  },
                ]
              : []),
            {
              // The only "New research" in the panel — it used to exist in both the header and
              // the action row.
              key: "new",
              group: "action",
              keep: 90,
              node: (
                <ActionPill onClick={newResearch} title="Clear and start a new research thread">
                  <Plus size={13} /> New research
                </ActionPill>
              ),
            },
            { key: "speak", group: "action", keep: 30, node: <SpeakToggle speech={speech} /> },
          ]}
        />
        {offline && (
          <p className="mb-2 text-center text-[12px]" style={{ color: "var(--warn)" }}>
            Deep Research needs the internet — flip the Network switch in the sidebar to go back online.
          </p>
        )}
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            ref={taRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                start();
              }
            }}
            rows={1}
            placeholder={
              offline
                ? "Offline — go online to research…"
                : r.turns.length
                  ? "Ask a follow-up — it continues this thread…"
                  : "Research a question…"
            }
            disabled={offline}
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60 disabled:opacity-50"
          />
          <MicButton onText={(t) => setQuery((p) => (p ? `${p} ${t}` : t))} />
          {r.running ? (
            <GlassButton accent onClick={r.stop} aria-label="Stop"><Stop /></GlassButton>
          ) : (
            <GlassButton accent onClick={start} disabled={!query.trim() || offline} aria-label="Research"><Send /></GlassButton>
          )}
        </div>
      </div>
    </>
  );
}
