"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ActionPill, ChatActions, SpeakToggle } from "@/components/chat/ChatActions";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { History as HistoryIcon, Plus, Research as ResearchIcon, Send, Stop } from "@/components/icons";
import { EmptyState } from "@/components/shell/EmptyState";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { getJSON } from "@/lib/api";
import { useResearch } from "@/lib/streaming/useResearch";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";

type RunMeta = { id: string; query: string; status: string; created_at: string };
type FullRun = { run: { query: string; status: string; report: string }; steps: { kind: string; title: string; detail: string }[] };

/** Deep Research mode of the Chat tab: multi-step, cited, resumable web research. */
export function ResearchMode({ switcher }: { switcher: ReactNode }) {
  const qc = useQueryClient();
  const { data: runs = [] } = useQuery({ queryKey: ["research-runs"], queryFn: () => getJSON<RunMeta[]>("/api/m/research/list") });
  const { data: net } = useQuery({ queryKey: ["network"], queryFn: () => getJSON<{ offline: boolean }>("/api/kernel/network") });
  const offline = !!net?.offline;
  const r = useResearch();
  const speech = useSpeech();
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [histOpen, setHistOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  useAutoSpeak(r.report, r.running, speech);

  useEffect(() => {
    if (!histOpen) return;
    const onDown = () => setHistOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [histOpen]);

  const start = async () => {
    const q = query.trim();
    if (!q || r.running || offline) return;
    setLastQuery(q);
    setQuery(""); // clear the box the moment the run starts (matches Chat)
    await r.run(q);
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };
  const regenerate = async () => {
    if (!lastQuery || r.running || offline) return;
    await r.run(lastQuery);
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };
  const newResearch = () => {
    speech.cancel();
    r.setReport("");
    r.setSteps([]);
    setQuery("");
    taRef.current?.focus();
  };
  const openRun = async (run: RunMeta) => {
    setHistOpen(false);
    if (run.status === "running") {
      r.reconnect(run.id);
      return;
    }
    const d = await getJSON<FullRun>(`/api/m/research/get/${run.id}`);
    r.setSteps(d.steps.map((s) => ({ kind: s.kind, title: s.title, detail: s.detail })));
    r.setReport(d.run.report);
  };
  const doResume = async (id: string) => {
    if (offline) return;
    await r.resume(id);
    qc.invalidateQueries({ queryKey: ["research-runs"] });
  };

  return (
    <>
      <PanelHeader icon={ResearchIcon} title="Deep Research" subtitle="Multi-step · cited · searches the web">
        <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
          <GlassButton onClick={() => setHistOpen((v) => !v)} className="h-8 gap-1.5 px-3 text-xs" title="Past research runs">
            <HistoryIcon size={15} /> Runs{runs.length ? ` · ${runs.length}` : ""}
          </GlassButton>
          {histOpen && (
            <div
              className="absolute right-0 top-full z-30 mt-1 max-h-[60vh] w-72 overflow-y-auto rounded-2xl border border-[var(--glass-stroke)] p-1.5 shadow-[var(--shadow-soft)]"
              style={{ background: "var(--glass-fill-strong)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
            >
              {runs.length === 0 && <p className="px-2 py-3 text-center text-[12px] text-ink-soft">No runs yet.</p>}
              {runs.map((run) => (
                <div key={run.id} className="flex items-center gap-1 rounded-xl px-2 py-1.5 hover:bg-[var(--accent-soft)]">
                  <button onClick={() => openRun(run)} className="min-w-0 flex-1 text-left">
                    <span className="text-[10px] text-ink-soft">{run.status}</span>
                    <div className="truncate text-[13px] text-ink">{run.query}</div>
                  </button>
                  {(run.status === "interrupted" || run.status === "error") && (
                    <button
                      onClick={() => doResume(run.id)}
                      disabled={r.running || offline}
                      className="shrink-0 rounded-full px-2 py-0.5 text-[10px] disabled:opacity-40"
                      style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
                      title="Resume from the last checkpoint"
                    >
                      Resume
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </PanelHeader>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {r.steps.length === 0 && !r.report && (
          <EmptyState
            icon={ResearchIcon}
            title="Deep Research"
            subtitle="Ask a question — GILD searches the web, reads sources, and writes a cited report."
          />
        )}
        {r.steps.length > 0 && (
          <div className="tile space-y-1 p-3">
            {r.steps.map((s, i) => (
              <div key={i} className="flex items-center gap-2 text-[13px]">
                <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase" style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}>{s.kind}</span>
                <span className="text-ink">{s.title}</span>
                {r.running && i === r.steps.length - 1 && <span className="text-[11px] text-ink-soft">…</span>}
              </div>
            ))}
          </div>
        )}
        {r.error && <div className="rounded-full bg-rose-500/15 px-4 py-2 text-sm text-rose-300">{r.error}</div>}
        {r.report && (
          <div className="tile p-4 text-[15px] leading-relaxed text-ink">
            <Markdown content={r.report} />
          </div>
        )}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        {switcher}
        {(r.report || speech.supported) && !r.running && (
          <ChatActions className="mb-2">
            {r.report && lastQuery && !offline && (
              <ActionPill onClick={regenerate} title="Run this research again">
                ↻ Regenerate
              </ActionPill>
            )}
            {r.report && (
              <ActionPill onClick={() => taRef.current?.focus()} title="Ask a follow-up question">
                ↳ Follow up
              </ActionPill>
            )}
            {(r.report || r.steps.length > 0) && (
              <ActionPill onClick={newResearch} title="Clear and start a new research">
                <Plus size={13} /> New research
              </ActionPill>
            )}
            <SpeakToggle speech={speech} />
          </ChatActions>
        )}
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
            placeholder={offline ? "Offline — go online to research…" : "Research a question…"}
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
