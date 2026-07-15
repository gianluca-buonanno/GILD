"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { CookbookContent } from "@/components/cookbook/CookbookPanel";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Agent as AgentIcon, Sparkles, Stop, System as SystemIcon } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { SystemPrivacy } from "@/components/system/SystemPrivacy";
import { getJSON, postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

type Gpu = {
  name: string;
  util_pct: number | null;
  vram_used_mib: number;
  vram_total_mib: number;
  temp_c: number | null;
  power_w: number | null;
  power_limit_w: number | null;
};
type Stats = {
  cpu: { name: string; percent: number; cores: number };
  ram: { used_mib: number; total_mib: number; percent: number };
  gpus: Gpu[];
};
type RunningModel = { name: string; size_vram_mib: number; size_mib: number; spilled: boolean; cpu_pct: number };
type InstalledModel = { name: string; size_mib: number; params: string | null; quant: string | null; loaded: boolean };
type Models = { running: RunningModel[]; installed: InstalledModel[] };
type Active = {
  id: string;
  kind: string;
  label: string;
  model: string | null;
  elapsed_s: number;
  tokens: number;
  tok_s: number;
  ttft_s: number | null;
  cancelling: boolean;
};
type Activity = { active: Active[] };
type Control = { offline: boolean; locked: boolean; keep_alive: string };

const gb = (mib: number) => (mib / 1024).toFixed(1);
const clamp = (n: number) => Math.max(0, Math.min(100, n || 0));
const fmtDur = (s: number) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

function MiniStat({ label, value, pct, sub }: { label: string; value: string; pct: number; sub?: string }) {
  return (
    <div className="tile p-2.5">
      <div className="flex items-baseline justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-soft/70">{label}</span>
        {sub && <span className="text-[10px] text-ink-soft">{sub}</span>}
      </div>
      <div className="mt-0.5 text-sm font-semibold text-ink">{value}</div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ background: "var(--glass-stroke)" }}>
        <div className="h-full rounded-full" style={{ width: `${clamp(pct)}%`, background: "var(--accent)", transition: "width 0.5s ease" }} />
      </div>
    </div>
  );
}

function Bar({ pct, left, right }: { pct: number; left: string; right: string }) {
  return (
    <div>
      <div className="flex justify-between text-[11px] text-ink-soft">
        <span>{left}</span>
        <span>{right}</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full" style={{ background: "var(--glass-stroke)" }}>
        <div className="h-full rounded-full" style={{ width: `${clamp(pct)}%`, background: "var(--accent)", transition: "width 0.5s ease" }} />
      </div>
    </div>
  );
}

function Spark({ data, label, unit, fixedMax }: { data: number[]; label: string; unit: string; fixedMax?: number }) {
  const w = 100;
  const h = 30;
  const m = Math.max(fixedMax ?? 0, ...data, 1);
  const pts = data.length < 2 ? "" : data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / m) * h}`).join(" ");
  const last = data.length ? data[data.length - 1] : 0;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex justify-between text-[11px] text-ink-soft">
        <span>{label}</span>
        <span className="text-ink">
          {Math.round(last)} {unit}
        </span>
      </div>
      <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="mt-1">
        {pts && <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  );
}

const btn =
  "rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1 text-[11px] text-ink transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-50";

const TABS = [
  ["live", "Live"],
  ["models", "Models"],
  ["catalog", "Get Models"],
  ["privacy", "Privacy"],
  ["control", "Control"],
] as const;
type Tab = (typeof TABS)[number][0];

export function SystemPanel() {
  const qc = useQueryClient();
  const statsQ = useQuery({ queryKey: ["system-stats"], queryFn: () => getJSON<Stats>("/api/m/system/stats"), refetchInterval: 1500 });
  const { data: models } = useQuery({ queryKey: ["system-models"], queryFn: () => getJSON<Models>("/api/m/system/models"), refetchInterval: 4000 });
  const { data: activity } = useQuery({ queryKey: ["system-activity"], queryFn: () => getJSON<Activity>("/api/m/system/activity"), refetchInterval: 1000 });
  const { data: control } = useQuery({ queryKey: ["system-control"], queryFn: () => getJSON<Control>("/api/m/system/control"), refetchInterval: 5000 });
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [tab, setTab] = useState<Tab>("live");

  const stats = statsQ.data;
  const g = stats?.gpus?.[0];
  const vramPct = g ? (g.vram_used_mib / g.vram_total_mib) * 100 : 0;
  const vramTotal = g?.vram_total_mib ?? 0;

  const tokSRef = useRef(0);
  tokSRef.current = (activity?.active ?? []).reduce((s, a) => s + (a.tok_s || 0), 0);

  const [hist, setHist] = useState<{ gpu: number; vram: number; toks: number }[]>([]);
  useEffect(() => {
    if (!stats) return;
    setHist((prev) =>
      [...prev, { gpu: g?.util_pct ?? 0, vram: vramPct, toks: tokSRef.current }].slice(-50),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statsQ.dataUpdatedAt]);

  const act = async (path: string, key: string, body: object = {}) => {
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await postJSON(path, body);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["system-models"] }),
        qc.invalidateQueries({ queryKey: ["system-activity"] }),
        qc.invalidateQueries({ queryKey: ["system-control"] }),
        qc.invalidateQueries({ queryKey: ["system-stats"] }),
        // keep the app-wide offline gating (Sidebar/Workspace/Get Models) in sync
        qc.invalidateQueries({ queryKey: ["network"] }),
        qc.invalidateQueries({ queryKey: ["capabilities"] }),
      ]);
    } finally {
      setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const spilled = models?.running.filter((m) => m.spilled) ?? [];
  const alarm =
    spilled.length > 0
      ? { color: "var(--danger)", msg: `${spilled.map((m) => m.name).join(", ")} spilled to system RAM — expect 5–20× slower generation. Free VRAM below.` }
      : vramPct > 95
        ? { color: "var(--warn)", msg: `VRAM ${Math.round(vramPct)}% full — loading another model may spill to system RAM.` }
        : null;

  const fitOf = (mib: number): string | null => {
    if (!vramTotal) return null;
    if (mib <= vramTotal * 0.92) return "var(--ok)";
    if (mib <= vramTotal * 1.1) return "var(--warn)";
    return "var(--danger)";
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={SystemIcon} title="System" subtitle="Hardware · models · live activity" />

      {/* Persistent header: alarm + compact hardware (visible on every tab) */}
      <div className="space-y-3 border-b border-[var(--glass-stroke)] px-4 pb-3 pt-2">
        {alarm && (
          <div
            className="rounded-xl border px-3 py-2 text-[13px]"
            style={{ borderColor: alarm.color, background: "color-mix(in srgb, var(--danger) 10%, transparent)" }}
          >
            <span className="font-semibold" style={{ color: alarm.color }}>
              ⚠ VRAM alert
            </span>
            <span className="ml-2 text-ink-soft">{alarm.msg}</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <MiniStat label="GPU" value={`${g?.util_pct ?? 0}%`} pct={g?.util_pct ?? 0} sub={g?.temp_c != null ? `${g.temp_c}°C` : g ? "" : "n/a"} />
          <MiniStat label="VRAM" value={g ? `${gb(g.vram_used_mib)}/${gb(g.vram_total_mib)} GB` : "—"} pct={vramPct} sub={g?.power_w != null ? `${g.power_w}W` : ""} />
          <MiniStat label="CPU" value={`${stats?.cpu.percent ?? 0}%`} pct={stats?.cpu.percent ?? 0} sub={stats ? `${stats.cpu.cores}T` : ""} />
          <MiniStat label="RAM" value={`${stats?.ram.percent ?? 0}%`} pct={stats?.ram.percent ?? 0} sub={stats ? `${gb(stats.ram.used_mib)}/${gb(stats.ram.total_mib)} GB` : ""} />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-[var(--glass-stroke)] px-3">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className="relative px-3 py-2.5 text-sm font-medium"
            style={{ color: tab === id ? "var(--text-primary)" : "var(--text-secondary)" }}
          >
            {label}
            {tab === id && (
              <motion.span
                layoutId="sys-tab"
                transition={SNAPPY}
                className="absolute inset-x-2 bottom-0 h-0.5 rounded-full"
                style={{ background: "var(--accent)" }}
              />
            )}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === "live" && (
          <div className="space-y-4">
            <div className="tile p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Running now</div>
              {activity && activity.active.length === 0 && (
                <div className="text-xs text-ink-soft">Idle — no chats or agents are generating.</div>
              )}
              {activity?.active.map((a) => {
                const Icon = a.kind === "agent" ? AgentIcon : Sparkles;
                return (
                  <div key={a.id} className="flex items-center gap-3 py-2">
                    <span className="text-accent">
                      <Icon size={16} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm text-ink">{a.label}</div>
                      <div className="flex flex-wrap gap-x-3 text-[11px] text-ink-soft">
                        <span>{a.model ?? a.kind}</span>
                        <span>{fmtDur(a.elapsed_s)}</span>
                        {a.tok_s > 0 && <span className="text-[var(--ok)]">{a.tok_s} tok/s</span>}
                        {a.ttft_s != null && <span>TTFT {a.ttft_s}s</span>}
                      </div>
                    </div>
                    <button onClick={() => act("/api/m/system/activity/stop", a.id, { id: a.id })} disabled={busy[a.id] || a.cancelling} className={btn}>
                      <span className="flex items-center gap-1">
                        <Stop size={12} /> {a.cancelling ? "Stopping" : "Stop"}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="tile p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Performance · last 60s</div>
              <div className="flex gap-4">
                <Spark data={hist.map((h) => h.gpu)} label="GPU" unit="%" fixedMax={100} />
                <Spark data={hist.map((h) => h.vram)} label="VRAM" unit="%" fixedMax={100} />
                <Spark data={hist.map((h) => h.toks)} label="Throughput" unit="tok/s" />
              </div>
            </div>

            {g && (
              <div className="tile p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="truncate text-sm font-semibold text-ink">{g.name}</div>
                  <div className="flex shrink-0 gap-3 text-[11px] text-ink-soft">
                    {g.temp_c != null && <span>{g.temp_c}°C</span>}
                    {g.power_w != null && <span>{g.power_w}{g.power_limit_w ? ` / ${g.power_limit_w}` : ""} W</span>}
                  </div>
                </div>
                <Bar pct={vramPct} left="VRAM" right={`${gb(g.vram_used_mib)} / ${gb(g.vram_total_mib)} GB`} />
              </div>
            )}
          </div>
        )}

        {tab === "models" && (
          <div className="space-y-4">
            <div className="tile p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Loaded in memory</div>
              {models && models.running.length === 0 && <div className="text-xs text-ink-soft">No models loaded — load one below.</div>}
              {models?.running.map((m) => (
                <div key={m.name} className="flex items-center gap-2 py-1.5 text-sm">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: m.spilled ? "var(--danger)" : "var(--ok)", boxShadow: `0 0 8px ${m.spilled ? "var(--danger)" : "var(--ok)"}` }}
                    title={m.spilled ? `${m.cpu_pct}% on system RAM (slow)` : "fully in VRAM"}
                  />
                  <span className="min-w-0 flex-1 truncate text-ink">{m.name}</span>
                  {m.spilled && <span className="shrink-0 text-[11px] text-[var(--danger)]">{m.cpu_pct}% on CPU</span>}
                  <span className="shrink-0 text-[11px] text-ink-soft">{gb(m.size_vram_mib)} GB VRAM</span>
                  <button onClick={() => act("/api/m/system/models/unload", m.name, { model: m.name })} disabled={busy[m.name]} className={btn}>
                    {busy[m.name] ? "…" : "Unload"}
                  </button>
                </div>
              ))}
            </div>

            <div className="tile p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Installed</div>
              {models?.installed.map((m) => {
                const fit = fitOf(m.size_mib);
                return (
                  <div key={m.name} className="flex items-center gap-2 py-1.5 text-sm">
                    {fit && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: fit }} title={`${gb(m.size_mib)} GB vs ${gb(vramTotal)} GB VRAM`} />}
                    <span className="min-w-0 flex-1 truncate text-ink">{m.name}</span>
                    <span className="hidden shrink-0 text-[11px] text-ink-soft sm:inline">
                      {[m.params, m.quant].filter(Boolean).join(" · ")} · {gb(m.size_mib)} GB
                    </span>
                    {m.loaded ? (
                      <span className="shrink-0 text-[11px] text-[var(--ok)]">loaded</span>
                    ) : (
                      <button onClick={() => act("/api/m/system/models/load", m.name, { model: m.name })} disabled={busy[m.name]} className={btn}>
                        {busy[m.name] ? "Loading…" : "Load"}
                      </button>
                    )}
                  </div>
                );
              })}
              <p className="pt-2 text-[11px] text-ink-soft/60">Browse & download more in the “Get Models” tab.</p>
            </div>
          </div>
        )}

        {tab === "catalog" && <CookbookContent />}

        {tab === "privacy" && <SystemPrivacy />}

        {tab === "control" && (
          <div className="tile p-4">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Control</div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
              <label className="flex items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--accent)]"
                  checked={!!control?.offline}
                  disabled={!!control?.locked}
                  onChange={(e) => act("/api/m/system/control", "offline", { offline: e.target.checked })}
                />
                Offline mode{control?.locked ? " (locked)" : ""}
              </label>
              <label className="flex items-center gap-2 text-ink-soft">
                Keep models loaded
                <select
                  value={control?.keep_alive ?? "15m"}
                  onChange={(e) => act("/api/m/system/control", "keep_alive", { keep_alive: e.target.value })}
                  className="rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[12px] text-ink"
                  style={{ background: "var(--glass-fill-strong)" }}
                >
                  <option value="0">until idle</option>
                  <option value="5m">5 min</option>
                  <option value="15m">15 min</option>
                  <option value="30m">30 min</option>
                  <option value="1h">1 hour</option>
                </select>
              </label>
              <button onClick={() => act("/api/m/system/models/unload-all", "unload-all")} disabled={busy["unload-all"]} className={btn}>
                {busy["unload-all"] ? "Freeing…" : "Unload all · free VRAM"}
              </button>
            </div>
          </div>
        )}
      </div>
    </GlassPanel>
  );
}
