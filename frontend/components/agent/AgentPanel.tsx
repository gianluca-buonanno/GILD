"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Agent as AgentIcon, Send, Stop } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { bubbleIn } from "@/lib/motion";
import { type Step, type ToolStep, useAgentStream } from "@/lib/streaming/useAgentStream";
import { useChatModel } from "@/lib/useChatModel";

const EXAMPLES = [
  "List the files in my workspace and summarize them",
  "Save a memory that I prefer TypeScript and concise answers",
  "What do you remember about me?",
];

function summarize(v: unknown): string {
  if (v == null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 600 ? s.slice(0, 600) + "…" : s;
}

function ToolCard({ step, onApprove }: { step: ToolStep; onApprove: (id: string, ok: boolean) => void }) {
  const pending = step.approval === "pending";
  const denied = step.approval === "denied";
  return (
    <motion.div variants={bubbleIn} initial="hidden" animate="show" layout className="tile p-3">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[12px] font-semibold text-accent">{step.name}</span>
        {step.approval && (
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
            style={{
              color: denied ? "var(--danger)" : step.approval === "approved" ? "var(--ok)" : "var(--warn)",
              background: denied ? "var(--danger-soft)" : step.approval === "approved" ? "var(--ok-soft)" : "var(--warn-soft)",
            }}
          >
            {step.approval}
          </span>
        )}
        {!step.done && !pending && !denied && (
          <span className="text-[11px] text-ink-soft">running…</span>
        )}
      </div>
      {Object.keys(step.args).length > 0 && (
        <pre className="mt-1 overflow-x-auto rounded-lg bg-[var(--code-surface)] px-2 py-1 text-[11px] text-ink-soft">
          {summarize(step.args)}
        </pre>
      )}

      {pending && (
        <div className="mt-2 flex items-center gap-2">
          <span className="mr-auto text-[12px] text-ink">This action needs your approval.</span>
          <GlassButton accent onClick={() => onApprove(step.id, true)} className="h-8 px-3 text-xs">
            Approve
          </GlassButton>
          <GlassButton onClick={() => onApprove(step.id, false)} className="h-8 px-3 text-xs">
            Deny
          </GlassButton>
        </div>
      )}

      {step.done && (
        <div className="mt-1.5 text-[12px]">
          {step.error ? (
            <span className="text-rose-400">{step.error}</span>
          ) : (
            <pre className="overflow-x-auto whitespace-pre-wrap text-ink-soft">{summarize(step.result)}</pre>
          )}
        </div>
      )}
    </motion.div>
  );
}

function StepView({ step, onApprove }: { step: Step; onApprove: (id: string, ok: boolean) => void }) {
  if (step.kind === "text") {
    if (!step.text.trim()) return null;
    return (
      <motion.div variants={bubbleIn} initial="hidden" animate="show" layout className="max-w-[85%]">
        <div
          className="rounded-3xl rounded-bl-md border px-4 py-3 text-[15px] leading-relaxed text-ink"
          style={{ background: "var(--bubble-ai)", borderColor: "var(--bubble-ai-stroke)" }}
        >
          <Markdown content={step.text} />
        </div>
      </motion.div>
    );
  }
  return <ToolCard step={step} onApprove={onApprove} />;
}

export function AgentPanel() {
  const { model } = useChatModel();
  const { task, steps, running, error, notice, run, approve, stop } = useAgentStream(model);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const pinnedRef = useRef(true);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: running ? "auto" : "smooth" });
    }
  }, [steps, task, running]);

  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, [input]);

  const submit = () => {
    const v = input.trim();
    if (!v || running) return;
    setInput("");
    run(v);
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={AgentIcon} title="Agent" subtitle="Tools · web · files · shell · memory — with approval" />

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 space-y-3 overflow-y-auto px-4 py-5">
        {notice && (
          <div
            className="mx-auto w-fit rounded-full border border-[var(--glass-stroke)] px-3 py-1 text-[11px] text-ink-soft"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            {notice}
          </div>
        )}
        {!task ? (
          <div className="flex h-full flex-col items-center justify-center gap-6 px-4 text-center">
            <div className="grid h-16 w-16 place-items-center rounded-3xl text-white shadow-[var(--shadow-soft)]" style={{ background: "var(--bubble-user)" }}>
              <AgentIcon size={30} />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-ink">Hand it a task</h2>
              <p className="mt-1 text-sm text-ink-soft">It plans, calls tools, and asks before anything risky.</p>
            </div>
            <div className="grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
              {EXAMPLES.map((e) => (
                <button key={e} onClick={() => run(e)} className="tile px-4 py-3 text-left text-sm text-ink transition-transform hover:-translate-y-0.5">
                  {e}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="flex justify-end">
              <div className="max-w-[80%] rounded-3xl rounded-br-md px-4 py-3 text-[15px] text-white" style={{ background: "var(--bubble-user)" }}>
                {task}
              </div>
            </div>
            <AnimatePresence initial={false}>
              {steps.map((s, i) => (
                <StepView key={i} step={s} onApprove={approve} />
              ))}
            </AnimatePresence>
            {running && <div className="text-[12px] text-ink-soft">working…</div>}
            {error && (
              <div className="mx-auto w-fit rounded-full bg-rose-500/15 px-4 py-2 text-sm text-rose-300">{error}</div>
            )}
          </>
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
            placeholder="Give the agent a task…"
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          {running ? (
            <GlassButton accent onClick={stop} aria-label="Stop">
              <Stop />
            </GlassButton>
          ) : (
            <GlassButton accent onClick={submit} disabled={!input.trim()} aria-label="Run">
              <Send />
            </GlassButton>
          )}
        </div>
        <p className="px-2 pt-1.5 text-center text-[11px] text-ink-soft/60">
          Local · private · dangerous tools pause for your approval
        </p>
      </div>
    </GlassPanel>
  );
}
