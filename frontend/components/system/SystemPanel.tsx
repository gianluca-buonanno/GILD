"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { GlassPanel } from "@/components/glass/GlassPanel";
import { Agent as AgentIcon, Sparkles, Stop, System as SystemIcon } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { getJSON, postJSON } from "@/lib/api";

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
const fmtDur = (s: number) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

function Ring({ value, label, sub }: { value: number; label: string; sub?: string }) {
  const r = 34;
  const C = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value || 0));
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative grid place-items-center">
        <svg width="84" height="84" viewBox="0 0 84 84">
          <circle cx="42" cy="42" r={r} fill="none" stroke="var(--glass-stroke)" strokeWidth="8" />
          <circle
            cx="42"
            cy="42"
            r={r}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - pct / 100)}
            transform="rotate(-90 42 42)"
            style={{ transition: "stroke-dashoffset 0.5s ease" }}
          />
        </svg>
        <div className="absolute text-lg font-semibold text-ink">
          {Math.round(pct)}
          <span className="text-xs text-ink-soft">%</span>
        </div>
      </div>
      <div className="text-xs text-ink-soft">{label}</div>
      {sub && <div className="text-[10px] text-ink-soft/70">{sub}</div>}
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
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: "var(--accent)", transition: "width 0.5s ease" }}
        />
      </div>
    </div>
  );
}

function Spark({ data, label, unit, fixedMax }: { data: number[]; label: string; unit: string; fixedMax?: number }) {
  const w = 100;
  const h = 30;
  const m = Math.max(fixedMax ?? 0, ...data, 1);
  const pts =
    data.length < 2
      ? ""
      : data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / m) * h}`).join(" ");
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
        {pts && (
          <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  );
}

const btn =
  "rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1 text-[11px] text-ink transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-50";

export function SystemPanel() {
  const qc = useQueryClient();
  const statsQ = useQuery({ queryKey: ["system-stats"], queryFn: () => getJSON<Stats>("/api/m/system/stats"), refetchInterval: 1500 });
  const { data: models } = useQuery({ queryKey: ["system-models"], queryFn: () => getJSON<Models>("/api/m/system/models"), refetchInterval: 4000 });
  const { data: activity } = useQuery({ queryKey: ["system-activity"], queryFn: () => getJSON<Activity>("/api/m/system/activity"), refetchInterval: 1000 });
  const { data: control } = useQuery({ queryKey: ["system-control"], queryFn: () => getJSON<Control>("/api/m/system/control"), refetchInterval: 5000 });
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  const stats = statsQ.data;
  const tokSRef = useRef(0);
  tokSRef.current = (activity?.active ?? []).reduce((s, a) => s + (a.tok_s || 0), 0);

  // Client-accumulated 60s history for the sparklines (one sample per stats poll).
  const [hist, setHist] = useState<{ gpu: number; vram: number; toks: number }[]>([]);
  useEffect(() => {
    if (!stats) return;
    const g = stats.gpus[0];
    setHist((prev) =>
      [
        ...prev.slice(-49),
        {
          gpu: g?.util_pct ?? 0,
          vram: g && g.vram_total_mib ? (g.vram_used_mib / g.vram_total_mib) * 100 : 0,
          toks: tokSRef.current,
        },
      ].slice(-50),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statsQ.dataUpdatedAt]);

  const act = async (path: string, key: string, body: object = {}) => {
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await postJSON(path, body);
      await qc.invalidateQueries({ queryKey: ["system-models"] });
      await qc.invalidateQueries({ queryKey: ["system-activity"] });
      await qc.invalidateQueries({ queryKey: ["system-control"] });
      await qc.invalidateQueries({ queryKey: ["system-stats"] });
    } finally {
      setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const vramTotal = stats?.gpus?.[0]?.vram_total_mib ?? 0;
  const vramPct = stats?.gpus?.[0]
    ? (stats.gpus[0].vram_used_mib / stats.gpus[0].vram_total_mib) * 100
    : 0;
  const spilled = models?.running.filter((m) => m.spilled) ?? [];
  const alarm =
    spilled.length > 0
      ? { color: "var(--danger)", msg: `${spilled.map((m) => m.name).join(", ")} spilled to system RAM — expect 5–20× slower generation. Unload something to free VRAM.` }
      : vramPct > 95
        ? { color: "var(--warn)", msg: `VRAM ${Math.round(vramPct)}% full — loading another model may spill to system RAM and crawl.` }
        : null;

  const fitOf = (mib: number): string | null => {
    if (!vramTotal) return null;
    if (mib <= vramTotal * 0.92) return "var(--ok)";
    if (mib <= vramTotal * 1.1) return "var(--warn)";
    return "var(--danger)";
  };

  const kindIcon = (k: string) => (k === "agent" ? AgentIcon : Sparkles);

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={SystemIcon} title="System" subtitle="Mission control — live activity, performance & models" />
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Spillover / pressure alarm */}
        {alarm && (
          <div
            className="rounded-xl border px-4 py-3 text-sm"
            style={{ borderColor: alarm.color, background: "color-mix(in srgb, var(--danger) 10%, transparent)" }}
          >
            <span className="font-semibold" style={{ color: alarm.color }}>
              ⚠ VRAM alert
            </span>
            <span className="ml-2 text-ink-soft">{alarm.msg}</span>
          </div>
        )}

        {/* Live activity */}
        <div className="tile p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Running now</div>
          {activity && activity.active.length === 0 && (
            <div className="text-xs text-ink-soft">Idle — no chats or agents are generating.</div>
          )}
          {activity?.active.map((a) => {
            const Icon = kindIcon(a.kind);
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
                <button
                  onClick={() => act("/api/m/system/activity/stop", a.id, { id: a.id })}
                  disabled={busy[a.id] || a.cancelling}
                  className={btn}
                >
                  <span className="flex items-center gap-1">
                    <Stop size={12} /> {a.cancelling ? "Stopping" : "Stop"}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {/* GPU(s) */}
        {stats?.gpus && stats.gpus.length > 0 ? (
          stats.gpus.map((g, i) => (
            <div key={i} className="tile p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="truncate text-sm font-semibold text-ink">{g.name}</div>
                <div className="flex shrink-0 gap-3 text-[11px] text-ink-soft">
                  {g.temp_c != null && <span>{g.temp_c}°C</span>}
                  {g.power_w != null && (
                    <span>
                      {g.power_w}
                      {g.power_limit_w ? ` / ${g.power_limit_w}` : ""} W
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-5">
                <Ring value={g.util_pct ?? 0} label="GPU" />
                <div className="flex-1">
                  <Bar
                    pct={g.vram_total_mib ? (g.vram_used_mib / g.vram_total_mib) * 100 : 0}
                    left="VRAM"
                    right={`${gb(g.vram_used_mib)} / ${gb(g.vram_total_mib)} GB`}
                  />
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="tile p-4 text-sm text-ink-soft">No NVIDIA GPU detected.</div>
        )}

        {/* CPU + RAM */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="tile flex flex-col p-4">
            <div className="mb-3 truncate text-sm font-semibold text-ink">{stats?.cpu.name ?? "CPU"}</div>
            <Ring value={stats?.cpu.percent ?? 0} label="CPU" sub={`${stats?.cpu.cores ?? "—"} threads`} />
          </div>
          <div className="tile flex flex-col p-4">
            <div className="mb-3 text-sm font-semibold text-ink">Memory</div>
            <Ring value={stats?.ram.percent ?? 0} label="RAM" sub={stats ? `${gb(stats.ram.used_mib)} / ${gb(stats.ram.total_mib)} GB` : undefined} />
          </div>
        </div>

        {/* Performance sparklines (last ~60s) */}
        <div className="tile p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Performance · last 60s</div>
          <div className="flex gap-4">
            <Spark data={hist.map((h) => h.gpu)} label="GPU" unit="%" fixedMax={100} />
            <Spark data={hist.map((h) => h.vram)} label="VRAM" unit="%" fixedMax={100} />
            <Spark data={hist.map((h) => h.toks)} label="Throughput" unit="tok/s" />
          </div>
        </div>

        {/* Control plane */}
        <div className="tile p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Control</div>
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

        {/* Loaded models */}
        <div className="tile p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Loaded in memory</div>
          {models && models.running.length === 0 && (
            <div className="text-xs text-ink-soft">No models loaded — load one below.</div>
          )}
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

        {/* Installed models */}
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
        </div>
      </div>
    </GlassPanel>
  );
}
