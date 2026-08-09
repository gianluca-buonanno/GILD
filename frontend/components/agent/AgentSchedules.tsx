"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Close, Play } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";

export type STask = {
  id: string;
  title: string;
  prompt: string;
  trigger_kind: string;
  trigger_value: string;
  channel: string;
  enabled: boolean;
  mode: string;
  auto_approve: boolean;
  last_run: string | null;
  last_result: string;
};

const BLANK = {
  title: "",
  prompt: "",
  trigger_kind: "interval",
  trigger_value: "3600",
  channel: "browser",
  mode: "agent",
  auto_approve: false,
};

/** A human summary of a trigger — "every 3600s" is not a sentence anyone thinks in. */
export function describeTrigger(kind: string, value: string): string {
  if (kind === "cron") return `cron · ${value}`;
  const s = Number(value) || 0;
  if (s % 86400 === 0 && s >= 86400) return s === 86400 ? "daily" : `every ${s / 86400} days`;
  if (s % 3600 === 0 && s >= 3600) return s === 3600 ? "hourly" : `every ${s / 3600} hours`;
  if (s % 60 === 0 && s >= 60) return s === 60 ? "every minute" : `every ${s / 60} minutes`;
  return `every ${s}s`;
}

/**
 * Recurring work. A schedule is a trigger plus the prompt to run — the execution itself is a
 * normal agent run (see AgentRun.task_id), so past executions live in the Runs list with their
 * full event log rather than as a truncated `last_result` string.
 */
export function AgentSchedules({
  seedPrompt,
  onSeedConsumed,
  onShowRuns,
}: {
  /** Prefilled when arriving via "Repeat this" on a finished run. */
  seedPrompt?: { title: string; prompt: string } | null;
  onSeedConsumed?: () => void;
  onShowRuns?: (taskId: string) => void;
}) {
  const qc = useQueryClient();
  const { data: tasks = [] } = useQuery({
    queryKey: ["stasks"],
    queryFn: () => getJSON<STask[]>("/api/m/tasks/tasks"),
  });
  const [form, setForm] = useState({ ...BLANK });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!seedPrompt) return;
    setForm({ ...BLANK, title: seedPrompt.title, prompt: seedPrompt.prompt });
    setOpen(true);
    onSeedConsumed?.();
  }, [seedPrompt]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => qc.invalidateQueries({ queryKey: ["stasks"] });
  const create = async () => {
    if (!form.title.trim() || !form.prompt.trim()) return;
    await postJSON("/api/m/tasks/tasks/create", form);
    setForm({ ...BLANK });
    setOpen(false);
    refresh();
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Schedules</h2>
        <GlassButton onClick={() => setOpen((v) => !v)} accent={open} className="ml-auto h-7 px-2.5 text-[11px]">
          {open ? "Cancel" : "New schedule"}
        </GlassButton>
      </div>

      {open && (
        <div className="tile space-y-2 p-3">
          <input
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="Title (e.g. Morning digest)"
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-soft/60"
          />
          <div className="flex items-start gap-2">
            <textarea
              value={form.prompt}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
              rows={2}
              placeholder="What should GILD do each time?"
              className="w-full resize-none bg-transparent text-sm text-ink outline-none placeholder:text-ink-soft/60"
            />
            <MicButton size={9} onText={(t) => setForm((f) => ({ ...f, prompt: f.prompt ? `${f.prompt} ${t}` : t }))} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <select
              value={form.trigger_kind}
              onChange={(e) => setForm({ ...form, trigger_kind: e.target.value })}
              aria-label="Trigger kind"
              className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
            >
              <option value="interval">every N seconds</option>
              <option value="cron">cron</option>
            </select>
            <input
              value={form.trigger_value}
              onChange={(e) => setForm({ ...form, trigger_value: e.target.value })}
              placeholder={form.trigger_kind === "cron" ? "0 9 * * *" : "3600"}
              aria-label="Trigger value"
              className="w-28 rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
            />
            <select
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value })}
              aria-label="Mode"
              className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink"
              title="agent = tool-using run with a full event log; chat = a plain completion"
            >
              <option value="agent">agent · tools</option>
              <option value="chat">chat · no tools</option>
            </select>
            {form.mode === "agent" && (
              <label
                className="flex items-center gap-1"
                title="Nobody is watching an unattended run, so dangerous tools (file writes, shell) are DENIED unless you allow them here."
              >
                <input
                  type="checkbox"
                  checked={form.auto_approve}
                  onChange={(e) => setForm({ ...form, auto_approve: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                auto-approve risky tools
              </label>
            )}
            <GlassButton accent onClick={create} className="ml-auto h-8 px-3 text-xs">
              Schedule
            </GlassButton>
          </div>
        </div>
      )}

      {tasks.length === 0 && !open && (
        <p className="px-1 py-2 text-center text-xs text-ink-soft">
          Nothing recurring yet. Schedule a prompt, or use “Repeat this” on a finished run.
        </p>
      )}

      {tasks.map((t) => (
        <div key={t.id} className="tile space-y-1.5 p-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium text-ink">{t.title}</span>
            <span
              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px]"
              style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
            >
              {t.mode === "agent" ? (t.auto_approve ? "agent · auto-approve" : "agent") : "chat"}
            </span>
            <span className="shrink-0 text-[11px] text-ink-soft">{describeTrigger(t.trigger_kind, t.trigger_value)}</span>
            <button
              onClick={() => postJSON("/api/m/tasks/tasks/update", { id: t.id, enabled: !t.enabled }).then(refresh)}
              className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px]"
              style={{
                background: t.enabled ? "var(--ok-soft)" : "var(--glass-fill-strong)",
                color: t.enabled ? "var(--ok)" : "var(--text-secondary)",
              }}
              title={t.enabled ? "Pause this schedule" : "Resume this schedule"}
            >
              {t.enabled ? "enabled" : "paused"}
            </button>
            <button
              onClick={() => postJSON("/api/m/tasks/tasks/run", { id: t.id }).then(refresh)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
              style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
              title="Run once now"
            >
              <Play size={10} /> Run now
            </button>
            <IconButton
              onClick={() => postJSON("/api/m/tasks/tasks/delete", { id: t.id }).then(refresh)}
              aria-label="Delete schedule"
            >
              <Close size={13} />
            </IconButton>
          </div>
          <p className="line-clamp-2 text-[12px] text-ink-soft">{t.prompt}</p>
          <div className="flex items-center gap-2 text-[11px] text-ink-soft/80">
            <span>{t.last_run ? `Last run ${new Date(t.last_run).toLocaleString()}` : "Never run"}</span>
            {t.mode === "agent" && (
              <button onClick={() => onShowRuns?.(t.id)} className="hover:underline" style={{ color: "var(--accent)" }}>
                See its runs
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
