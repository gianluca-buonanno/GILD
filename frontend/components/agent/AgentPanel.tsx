"use client";

import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";

import { SpeakToggle } from "@/components/chat/ChatActions";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Agent as AgentIcon, Close, Interject, Plus, Refresh, Send, Stop, Tasks as TasksIcon } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { AgentSchedules } from "./AgentSchedules";
import { AgentTodos } from "./AgentTodos";
import { type AgentRunMeta, useAgentRuns } from "@/lib/agent/useAgentRuns";
import { type Step, type ToolStep, type Vitals, useAgentRun } from "@/lib/agent/useAgentRun";
import { useChatModel } from "@/lib/useChatModel";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";

const EXAMPLES = [
  "Search the web for today's top AI news and summarize the 3 biggest stories",
  "List the files in my workspace, then write a README.md describing them",
  "What do you remember about me? Then save anything new from this: I prefer dark themes",
];

const STATUS_COLOR: Record<string, string> = {
  queued: "var(--warn)",
  running: "var(--accent)",
  done: "var(--ok)",
  error: "var(--danger)",
  cancelled: "var(--muted, #9aa4b2)",
  interrupted: "var(--muted, #9aa4b2)",
};

const fmtTime = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

function StatusDot({ status }: { status: string }) {
  return (
    <span
      className={`h-2 w-2 shrink-0 rounded-full ${status === "running" ? "animate-pulse" : ""}`}
      style={{
        background: STATUS_COLOR[status] ?? "var(--glass-stroke)",
        boxShadow: status === "running" ? "0 0 8px var(--accent)" : undefined,
      }}
      title={status}
    />
  );
}

function VitalsBar({ v }: { v: Vitals }) {
  const pct = v.ctxTokens && v.ctxBudget ? Math.min(100, Math.round((v.ctxTokens / v.ctxBudget) * 100)) : 0;
  const color = pct > 92 ? "var(--danger)" : pct > 75 ? "var(--warn)" : "var(--accent)";
  return (
    <div
      className="flex items-center gap-2 text-[11px] text-ink-soft"
      title={`Context window: ~${v.ctxTokens ?? "?"} of ${v.ctxBudget ?? "?"} tokens used`}
    >
      <span>
        step <span className="text-ink">{v.step}</span>/{v.maxSteps}
      </span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full" style={{ background: "var(--glass-stroke)" }}>
        <span className="block h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
      </span>
      <span style={{ color: pct > 75 ? color : undefined }}>ctx {pct}%</span>
    </div>
  );
}

const summarize = (v: unknown, max = 600): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 1);
  return s && s.length > max ? s.slice(0, max) + " …" : (s ?? "");
};

function ToolCard({
  step,
  onApprove,
}: {
  step: ToolStep;
  onApprove: (id: string, approved: boolean, always?: boolean) => void;
}) {
  const pending = step.approval === "pending" && !step.done;
  const riskColor = step.risk === "high" ? "var(--danger)" : "var(--warn)";
  const isDelegate = step.name === "agent.delegate";
  return (
    <div className="tile p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12.5px] font-semibold text-accent">
          {isDelegate ? "⑂ subagent" : step.name}
        </span>
        {step.approval && (
          <span
            className="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide"
            style={{
              background:
                step.approval === "denied" ? "var(--danger-soft)" : step.approval === "approved" ? "var(--ok-soft)" : "var(--accent-soft)",
              color: step.approval === "denied" ? "var(--danger)" : step.approval === "approved" ? "var(--ok)" : "var(--accent)",
            }}
          >
            {step.approval}
          </span>
        )}
        {!step.done && !pending && <span className="text-[11px] text-ink-soft">running…</span>}
      </div>

      {isDelegate && typeof step.args?.task === "string" ? (
        <div className="mt-1.5 text-[13px] text-ink">{String(step.args.task)}</div>
      ) : (
        <pre
          className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg p-2 text-[11.5px] text-ink-soft"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          {summarize(step.args)}
        </pre>
      )}

      {pending && (
        <div
          className="mt-2 rounded-xl border p-2.5"
          style={{ borderColor: riskColor, background: "color-mix(in srgb, var(--danger) 6%, transparent)" }}
        >
          <div className="flex items-center gap-2">
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white"
              style={{ background: riskColor }}
            >
              {step.risk ?? "medium"} risk
            </span>
            <span className="text-[13px] text-ink">{step.summary ?? `Run ${step.name}?`}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <GlassButton accent className="!h-8 !px-3 text-[12px]" onClick={() => onApprove(step.id, true)}>
              Approve
            </GlassButton>
            <GlassButton className="!h-8 !px-3 text-[12px]" onClick={() => onApprove(step.id, true, true)}>
              Approve · always this run
            </GlassButton>
            <GlassButton className="!h-8 !px-3 text-[12px]" onClick={() => onApprove(step.id, false)}>
              Deny
            </GlassButton>
          </div>
        </div>
      )}

      {step.done && step.error && (
        <div className="mt-2 text-[12.5px]" style={{ color: "var(--danger)" }}>
          {step.error}
        </div>
      )}
      {step.done && !step.error && step.result != null && !isDelegate && (
        <pre
          className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg p-2 text-[12px] text-ink"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          {summarize(step.result, 1200)}
        </pre>
      )}
      {step.done && !step.error && isDelegate && step.result != null && (
        <div className="mt-2 rounded-lg p-2 text-[13px] text-ink" style={{ background: "var(--glass-fill-strong)" }}>
          <Markdown content={String(step.result)} />
        </div>
      )}
    </div>
  );
}

/** Group consecutive steps by agent-tag so subagent activity nests visually. */
function groupSteps(steps: Step[]): { agent: string | null; steps: Step[] }[] {
  const out: { agent: string | null; steps: Step[] }[] = [];
  for (const s of steps) {
    const agent = s.agent ?? null;
    const last = out[out.length - 1];
    if (last && last.agent === agent) last.steps.push(s);
    else out.push({ agent, steps: [s] });
  }
  return out;
}

function ModeChip({
  on,
  onClick,
  label,
  icon: Icon,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  icon: (p: { size?: number; className?: string }) => ReactElement;
}) {
  return (
    <button
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] transition-colors"
      style={
        on
          ? { background: "var(--accent-soft)", color: "var(--accent)", borderColor: "var(--accent)" }
          : { color: "var(--text-secondary)", borderColor: "var(--glass-stroke)" }
      }
    >
      <Icon size={13} /> {label}
    </button>
  );
}

export function AgentPanel() {
  const { runs, enqueue, remove } = useAgentRuns();
  const { model, installed, setModel, options } = useChatModel();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<"auto" | "steer" | "new">("auto");
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const run = useAgentRun(selectedId);
  const speech = useSpeech();
  // The agent's "answer" is its most recent spoken (text) step; read it aloud when Speak is on.
  const answerText = useMemo(() => {
    for (let i = run.steps.length - 1; i >= 0; i--) {
      const s = run.steps[i];
      if (s.kind === "text") return s.text;
    }
    return "";
  }, [run.steps]);
  useAutoSpeak(answerText, run.live, speech);

  // Guards against the poll clobbering an intentional selection:
  const pendingRef = useRef<string | null>(null); // a just-created run the poll hasn't seen yet
  const clearedRef = useRef(false); // the user pressed "New task" — keep the blank slate

  const sel = useMemo(() => runs.find((r) => r.id === selectedId) ?? null, [runs, selectedId]);
  const active = !!sel && (sel.status === "running" || sel.status === "queued");
  const effectiveMode: "steer" | "new" | "followup" =
    mode === "new" ? "new" : active ? "steer" : sel ? "followup" : "new";

  // Auto-select: newest active run, else newest run — but never override intent.
  useEffect(() => {
    if (selectedId) {
      if (runs.some((r) => r.id === selectedId)) {
        if (pendingRef.current === selectedId) pendingRef.current = null;
        return;
      }
      if (pendingRef.current === selectedId) return; // fresh enqueue, poll catching up
      // selection points at a vanished run — fall through and reselect
    } else if (clearedRef.current) {
      return;
    }
    const activeRun = runs.find((r) => r.status === "running" || r.status === "queued");
    setSelectedId(activeRun?.id ?? runs[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs, selectedId]);

  useEffect(() => setMode("auto"), [selectedId, sel?.status]);

  // The Agent tab is now the single home for "work GILD does for me": one-off runs, recurring
  // schedules (a run with a trigger), and a plain checklist of things YOU do.
  const [railTab, setRailTab] = useState<"runs" | "schedules" | "todo">("runs");
  const [taskFilter, setTaskFilter] = useState<string | null>(null);
  const [seedSchedule, setSeedSchedule] = useState<{ title: string; prompt: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  useEffect(() => {
    if (pinnedRef.current) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" });
    }
  }, [run.steps]);

  const submit = async () => {
    const text = input.trim();
    if (!text) return;
    setInput("");
    setSubmitErr(null);
    try {
      if (effectiveMode === "steer" && selectedId) {
        await run.steer(text);
        return;
      }
      const body: {
        prompt: string;
        model?: string | null;
        options?: Record<string, unknown>;
        continue_from?: string | null;
      } = { prompt: text, model, options };
      if (effectiveMode === "followup" && sel) body.continue_from = sel.id;
      const created = await enqueue.mutateAsync(body);
      pendingRef.current = created.id;
      clearedRef.current = false;
      setSelectedId(created.id);
    } catch (e) {
      setInput(text); // never lose what the user typed
      setSubmitErr((e as { message?: string })?.message ?? "Couldn't reach the agent — try again.");
    }
  };

  const visibleRuns = useMemo(
    () => (taskFilter ? runs.filter((r) => r.task_id === taskFilter) : runs),
    [runs, taskFilter],
  );
  const groups = useMemo(() => groupSteps(run.steps), [run.steps]);
  const queuedCount = runs.filter((r) => r.status === "queued").length;

  return (
    <GlassPanel className="flex h-full overflow-hidden">
      {/* ── Run list / queue rail ─────────────────────────────────────────── */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--glass-stroke)] sm:flex">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--glass-stroke)] px-3 py-3">
          <div
            className="inline-flex rounded-full border border-[var(--glass-stroke)] p-0.5"
            style={{ background: "var(--glass-fill-strong)" }}
            role="tablist"
            aria-label="Agent section"
          >
            {([
              ["runs", "Runs"],
              ["schedules", "Recurring"],
              ["todo", "To-do"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={railTab === id}
                onClick={() => setRailTab(id)}
                className="rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={
                  railTab === id
                    ? { background: "var(--accent-soft)", color: "var(--accent)" }
                    : { color: "var(--text-secondary)" }
                }
              >
                {label}
              </button>
            ))}
          </div>
          {railTab === "runs" && (
            <button
              onClick={() => {
                clearedRef.current = true;
                setSelectedId(null);
                setMode("new");
              }}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--glass-stroke)] text-ink hover:bg-[var(--accent-soft)]"
              title="New task"
            >
              <Plus size={14} />
            </button>
          )}
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {railTab !== "runs" && (
            <div className="px-2 py-3 text-[12px] text-ink-soft">
              {railTab === "schedules" ? "Recurring work is listed on the right." : "Your checklist is on the right."}
            </div>
          )}
          {railTab === "runs" && taskFilter && (
            <button
              onClick={() => setTaskFilter(null)}
              className="mb-1 flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--accent-soft)]"
              style={{ color: "var(--accent)" }}
            >
              <Close size={11} /> Showing one schedule&apos;s runs — clear
            </button>
          )}
          {railTab === "runs" && visibleRuns.length === 0 && (
            <div className="px-2 py-3 text-[12px] text-ink-soft">No runs yet.</div>
          )}
          {railTab === "runs" && visibleRuns.map((r: AgentRunMeta) => (
            <div
              key={r.id}
              onClick={() => {
                clearedRef.current = false;
                setSelectedId(r.id);
              }}
              className={`group flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 ${
                selectedId === r.id ? "border border-[var(--glass-stroke)]" : "hover:bg-[var(--glass-fill-strong)]"
              }`}
              style={selectedId === r.id ? { background: "var(--accent-soft)" } : undefined}
            >
              <StatusDot status={r.status} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] text-ink">{r.title || r.prompt}</div>
                <div className="flex items-center gap-1 text-[10.5px] text-ink-soft">
                  {r.task_id && (
                    <span title="Produced by a schedule" className="shrink-0" style={{ color: "var(--accent)" }}>
                      <Refresh size={9} />
                    </span>
                  )}
                  <span className="truncate">
                    {r.status} · {fmtTime(r.created_at)}
                  </span>
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  remove.mutate(r.id);
                  if (selectedId === r.id) {
                    clearedRef.current = false;
                    setSelectedId(null);
                  }
                }}
                className="hidden text-[12px] text-ink-soft hover:text-[var(--danger)] group-hover:block"
                title={r.status === "queued" ? "Remove from queue" : "Delete run"}
              >
                <Close size={13} />
              </button>
            </div>
          ))}
        </div>
        {queuedCount > 0 && (
          <div className="border-t border-[var(--glass-stroke)] px-3 py-2 text-[11px] text-ink-soft">
            {queuedCount} task{queuedCount > 1 ? "s" : ""} queued — runs auto-advance
          </div>
        )}
      </aside>

      {/* ── Main column ───────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        <PanelHeader
          icon={AgentIcon}
          title="Agent"
          subtitle="Runs, schedules & to-dos — everything GILD does for you"
        />

        {railTab !== "runs" && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mx-auto max-w-2xl">
              {railTab === "schedules" ? (
                <AgentSchedules
                  seedPrompt={seedSchedule}
                  onSeedConsumed={() => setSeedSchedule(null)}
                  onShowRuns={(taskId) => {
                    setTaskFilter(taskId);
                    setRailTab("runs");
                  }}
                />
              ) : (
                <AgentTodos />
              )}
            </div>
          </div>
        )}

        {railTab === "runs" && (
        <div
          ref={scrollRef}
          onScroll={() => {
            const el = scrollRef.current;
            if (el) pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          }}
          className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
        >
          {!sel && run.steps.length === 0 && (
            <div className="grid h-full place-items-center">
              <div className="max-w-md text-center">
                <div
                  className="mx-auto grid h-16 w-16 place-items-center rounded-3xl"
                  style={{ background: "var(--accent-soft)" }}
                >
                  <AgentIcon className="text-accent" size={30} />
                </div>
                <h2 className="mt-4 text-xl font-semibold text-ink">Give the agent a task</h2>
                <p className="mx-auto mt-2 max-w-sm text-sm text-ink-soft">
                  It works with tools — web, files, shell, memory, subagents — and asks before anything risky.
                  Queue several tasks; steer mid-run when you forgot something.
                </p>
                <div className="mt-4 flex flex-col gap-1.5">
                  {EXAMPLES.map((e) => (
                    <button
                      key={e}
                      onClick={() => setInput(e)}
                      className="rounded-xl border border-[var(--glass-stroke)] px-3 py-2 text-left text-[12.5px] text-ink-soft hover:bg-[var(--accent-soft)] hover:text-ink"
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {sel && (
            <div className="tile flex items-start gap-2 p-3">
              <StatusDot status={sel.status} />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium text-ink">{sel.prompt}</div>
                <div className="mt-0.5 text-[11px] text-ink-soft">
                  {sel.status}
                  {sel.model ? ` · ${sel.model}` : ""} · {fmtTime(sel.created_at)}
                  {sel.status === "queued" && " — will start automatically"}
                </div>
                {sel.error && sel.status !== "done" && (
                  <div className="mt-1 text-[12px]" style={{ color: "var(--danger)" }}>
                    {sel.error}
                  </div>
                )}
              </div>
            </div>
          )}

          {groups.map((g, gi) =>
            g.agent === null ? (
              <div key={gi} className="space-y-3">
                {g.steps.map((s, i) =>
                  s.kind === "text" ? (
                    s.text.trim() ? (
                      <div key={i} className="tile p-3.5 text-[14.5px] leading-relaxed text-ink">
                        <Markdown content={s.text} />
                      </div>
                    ) : null
                  ) : s.kind === "note" ? (
                    <div key={i} className="text-center text-[11.5px] text-ink-soft">
                      {s.text}
                    </div>
                  ) : (
                    <ToolCard key={s.id} step={s} onApprove={run.approve} />
                  ),
                )}
              </div>
            ) : (
              <div key={gi} className="ml-4 space-y-2 border-l-2 pl-3" style={{ borderColor: "var(--accent-soft)" }}>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-soft/70">⑂ subagent</div>
                {g.steps.map((s, i) =>
                  s.kind === "text" ? (
                    s.text.trim() ? (
                      <div
                        key={i}
                        className="rounded-xl p-2.5 text-[13px] leading-relaxed text-ink-soft"
                        style={{ background: "var(--glass-fill-strong)" }}
                      >
                        <Markdown content={s.text} />
                      </div>
                    ) : null
                  ) : s.kind === "note" ? (
                    <div key={i} className="text-[11px] text-ink-soft">
                      {s.text}
                    </div>
                  ) : (
                    <ToolCard key={s.id} step={s} onApprove={run.approve} />
                  ),
                )}
              </div>
            ),
          )}

          {sel?.status === "running" && (
            <div className="flex items-center gap-2 text-[12px] text-ink-soft">
              <span className="h-2 w-2 animate-pulse rounded-full" style={{ background: "var(--accent)" }} />
              working…
            </div>
          )}
          {run.error && (
            <div
              className="mx-auto w-fit rounded-full px-4 py-1.5 text-[12.5px]"
              style={{ background: "var(--danger-soft)", color: "var(--danger)" }}
            >
              {run.error}
            </div>
          )}
        </div>

        )}

        {/* ── Composer ──────────────────────────────────────────────────────── */}
        {railTab === "runs" && (
        <div className="border-t border-[var(--glass-stroke)] p-3">
          {submitErr && (
            <div className="mb-2 text-[12px]" style={{ color: "var(--danger)" }}>
              {submitErr}
            </div>
          )}
          {/* Vitals are live telemetry, not a control — they get their own status line above the
              deck rather than a slot inside it, so the control row stays all-buttons. */}
          {sel?.status === "running" && run.vitals && (
            <div className="mb-2 flex justify-center">
              <VitalsBar v={run.vitals} />
            </div>
          )}
          <ControlDeck
            className="mb-2"
            items={[
              {
                key: "model",
                group: "config",
                keep: 80,
                node: (
                  <select
                    aria-label="Agent model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="h-8 appearance-none rounded-lg border border-[var(--glass-stroke)] py-1 pl-2.5 pr-6 text-[12px] font-medium text-ink outline-none"
                    style={{ background: "var(--glass-fill-strong)" }}
                  >
                    {(installed.some((m) => m.id === model) ? installed : [{ id: model, name: model }, ...installed]).map(
                      (m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ),
                    )}
                  </select>
                ),
              },
              ...(sel
                ? active
                  ? [
                      {
                        key: "steer",
                        group: "action" as const,
                        keep: 100,
                        node: (
                          <ModeChip icon={Interject} on={effectiveMode === "steer"} onClick={() => setMode("auto")} label="Steer this run" />
                        ),
                      },
                      {
                        key: "queue-new",
                        group: "action" as const,
                        keep: 90,
                        node: <ModeChip icon={Plus} on={effectiveMode === "new"} onClick={() => setMode("new")} label="Queue new task" />,
                      },
                    ]
                  : [
                      {
                        key: "followup",
                        group: "action" as const,
                        keep: 100,
                        node: (
                          <ModeChip icon={Interject} on={effectiveMode === "followup"} onClick={() => setMode("auto")} label="Follow up" />
                        ),
                      },
                      {
                        key: "new",
                        group: "action" as const,
                        keep: 90,
                        node: <ModeChip icon={Plus} on={effectiveMode === "new"} onClick={() => setMode("new")} label="New task" />,
                      },
                    ]
                : []),
              // Turn a run you liked into recurring work without retyping the prompt.
              ...(sel && !active
                ? [
                    {
                      key: "repeat",
                      group: "action" as const,
                      keep: 50,
                      node: (
                        <GlassButton
                          onClick={() => {
                            setSeedSchedule({ title: sel.title || "Recurring task", prompt: sel.prompt });
                            setRailTab("schedules");
                          }}
                          className="h-8 gap-1.5 px-3 text-xs"
                          title="Run this on a schedule from now on"
                        >
                          <Refresh size={13} /> Repeat this
                        </GlassButton>
                      ),
                    },
                  ]
                : []),
              { key: "speak", group: "action", keep: 30, node: <SpeakToggle speech={speech} /> },
            ]}
          />
          <div className="tile flex items-end gap-2 p-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              placeholder={
                effectiveMode === "steer"
                  ? "Add info or corrections — the agent picks it up next step…"
                  : effectiveMode === "followup"
                    ? "Follow up on this run…"
                    : "Give the agent a task…"
              }
              className="max-h-40 min-h-[38px] flex-1 resize-none bg-transparent px-3 py-2 text-[14.5px] text-ink outline-none placeholder:text-ink-soft/60"
            />
            <MicButton onText={(t) => setInput((p) => (p ? `${p} ${t}` : t))} />
            {sel?.status === "running" && (
              <GlassButton onClick={run.cancel} aria-label="Stop run" title="Stop this run (server-side)">
                <Stop />
              </GlassButton>
            )}
            <GlassButton
              accent
              onClick={submit}
              disabled={!input.trim()}
              aria-label={effectiveMode === "steer" ? "Send update" : "Run"}
            >
              <Send />
            </GlassButton>
          </div>
        </div>
        )}
      </div>
    </GlassPanel>
  );
}
