"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Cookbook as CookbookIcon } from "@/components/icons";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";
import { useUI } from "@/store/ui";

import { type PullState, useModelPull } from "./usePull";

type Gpu = {
  name: string;
  vram_total_mib: number;
  vram_used_mib: number;
  vram_free_mib: number;
  driver: string | null;
  source: string;
};
type Hardware = {
  gpus: Gpu[];
  cpu: { name: string; cores_physical: number; cores_logical: number };
  ram: { total_mib: number; available_mib: number };
  platform: string;
};
type Model = {
  id: string;
  name: string;
  family: string;
  params_b: number | null;
  quant: string;
  ctx: number | null;
  download_gb?: number;
  tags: string[];
  blurb: string;
  role?: string;
  curated: boolean;
  classification: string;
  score: number;
  gpu_layers: number;
  est_total_mib: number;
  speed: string;
  installed: boolean;
};
type CatalogResp = { hardware: Hardware; models: Model[]; extras: Model[] };

const FIT: Record<string, { label: string; color: string; bg: string }> = {
  fits_gpu: { label: "Fits on GPU", color: "#10b981", bg: "rgba(16,185,129,0.16)" },
  hybrid_offload: { label: "Hybrid GPU+CPU", color: "#f59e0b", bg: "rgba(245,158,11,0.16)" },
  cpu_only: { label: "CPU only", color: "#38bdf8", bg: "rgba(56,189,248,0.16)" },
  wont_run: { label: "Won't run", color: "#a1a1aa", bg: "rgba(113,113,122,0.18)" },
  unknown: { label: "Installed", color: "#a1a1aa", bg: "rgba(160,160,160,0.16)" },
};

const ROLE_LABEL: Record<string, string> = {
  default: "Recommended",
  speed: "Fastest",
  coding: "Coding",
  reach: "Reach",
  batch: "Batch / CPU",
  vision: "Vision",
};

const CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072];
const ctxLabel = (n: number) => (n >= 1024 ? `${Math.round(n / 1024)}K` : `${n}`);
const gb = (mib: number) => (mib / 1024).toFixed(1);

function Bar({ pct, tint = "var(--accent)" }: { pct: number; tint?: string }) {
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ background: "var(--accent-soft)" }}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <motion.div
        className="h-full rounded-full"
        style={{ background: tint }}
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
        transition={SNAPPY}
      />
    </div>
  );
}

function IndeterminateBar() {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--accent-soft)" }}>
      <motion.div
        className="h-full w-1/3 rounded-full"
        style={{ background: "var(--accent)" }}
        animate={{ x: ["-100%", "300%"] }}
        transition={{ duration: 1.1, repeat: Infinity, ease: "easeInOut" }}
      />
    </div>
  );
}

function HardwareStrip({ hw }: { hw: Hardware }) {
  const gpu = hw.gpus[0];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className="tile p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">GPU</div>
        <div className="truncate text-sm font-medium text-ink" title={gpu?.name}>
          {gpu?.name ?? "No NVIDIA GPU detected"}
        </div>
        {gpu && (
          <>
            <div className="mt-2">
              <Bar pct={(gpu.vram_used_mib / gpu.vram_total_mib) * 100} />
            </div>
            <div className="mt-1 text-[11px] text-ink-soft">
              {gb(gpu.vram_used_mib)} / {gb(gpu.vram_total_mib)} GB used · {gb(gpu.vram_free_mib)} GB free
            </div>
          </>
        )}
      </div>
      <div className="tile p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">CPU</div>
        <div className="truncate text-sm font-medium text-ink" title={hw.cpu.name}>
          {hw.cpu.name}
        </div>
        <div className="mt-2 text-[11px] text-ink-soft">
          {hw.cpu.cores_physical} cores · {hw.cpu.cores_logical} threads
        </div>
      </div>
      <div className="tile p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">RAM</div>
        <div className="text-sm font-medium text-ink">{gb(hw.ram.total_mib)} GB</div>
        <div className="mt-2">
          <Bar pct={((hw.ram.total_mib - hw.ram.available_mib) / hw.ram.total_mib) * 100} />
        </div>
        <div className="mt-1 text-[11px] text-ink-soft">{gb(hw.ram.available_mib)} GB available</div>
      </div>
    </div>
  );
}

function ModelCard({
  m,
  pull,
  pullState,
  onRemove,
  onUse,
}: {
  m: Model;
  pull: (id: string) => void;
  pullState?: PullState;
  onRemove: (id: string) => void;
  onUse: (id: string) => void;
}) {
  const fit = FIT[m.classification] ?? FIT.unknown;
  const disabled = m.classification === "wont_run";
  const pulling = pullState?.active;

  return (
    <motion.div
      layout
      className="tile flex flex-col gap-2 p-4"
      style={m.role === "default" ? { boxShadow: "0 0 0 1.5px var(--accent), var(--shadow-soft)" } : undefined}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-ink">{m.name}</span>
            {m.role && (
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
                style={{ background: "var(--bubble-user)" }}
              >
                {ROLE_LABEL[m.role] ?? m.role}
              </span>
            )}
          </div>
          {m.curated && m.params_b != null && (
            <div className="mt-0.5 text-[11px] text-ink-soft">
              {m.params_b}B · {m.quant.toUpperCase()} · {((m.ctx ?? 8192) / 1024).toFixed(0)}K ctx
              {m.download_gb ? ` · ${m.download_gb} GB download` : ""}
            </div>
          )}
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{ color: fit.color, background: fit.bg }}
        >
          {fit.label}
        </span>
      </div>

      <p className="text-[13px] leading-snug text-ink-soft">{m.blurb}</p>

      {m.est_total_mib > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-soft">
          <span title="Estimated VRAM footprint at the selected context">≈ {gb(m.est_total_mib)} GB VRAM</span>
          <span>·</span>
          <span className="capitalize">{m.speed}</span>
          {m.classification === "hybrid_offload" && (
            <>
              <span>·</span>
              <span>{m.gpu_layers} layers on GPU</span>
            </>
          )}
        </div>
      )}

      <div className="mt-1">
        {m.installed ? (
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium" style={{ color: "#10b981" }}>
              ✓ Installed
            </span>
            <div className="flex items-center gap-1">
              <GlassButton accent onClick={() => onUse(m.id)} className="h-8 px-3 text-xs">
                Use in Chat
              </GlassButton>
              <button
                onClick={() => onRemove(m.id)}
                className="rounded-full px-3 py-1 text-xs text-ink-soft hover:text-ink"
              >
                Remove
              </button>
            </div>
          </div>
        ) : pulling ? (
          <div className="flex flex-col gap-1.5">
            {pullState?.pct != null ? <Bar pct={pullState.pct} /> : <IndeterminateBar />}
            <div className="flex justify-between text-[11px] text-ink-soft">
              <span className="truncate">{pullState?.status}</span>
              <span>{pullState?.pct != null ? `${pullState.pct}%` : ""}</span>
            </div>
          </div>
        ) : pullState?.error ? (
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs text-rose-400" title={pullState.error}>
              {pullState.error}
            </span>
            <GlassButton accent onClick={() => pull(m.id)} className="h-8 px-3 text-xs">
              Retry
            </GlassButton>
          </div>
        ) : (
          <GlassButton accent disabled={disabled} onClick={() => pull(m.id)} className="h-9 w-full text-sm">
            {disabled ? "Too large for this machine" : "Pull model"}
          </GlassButton>
        )}
      </div>
    </motion.div>
  );
}

export function CookbookPanel() {
  const qc = useQueryClient();
  const setSelectedModel = useUI((s) => s.setSelectedModel);
  const setActiveView = useUI((s) => s.setActiveView);
  const [ctxIdx, setCtxIdx] = useState(2); // default 8192
  const ctx = CTX_STEPS[ctxIdx];

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["cookbook-catalog", ctx],
    queryFn: () => getJSON<CatalogResp>(`/api/m/cookbook/catalog?ctx=${ctx}`),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["cookbook-catalog"] });
  const { state, pull } = useModelPull(invalidate);

  const onRemove = async (id: string) => {
    try {
      await fetch(`${API_BASE}/api/m/cookbook/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: id }),
      });
    } finally {
      invalidate();
    }
  };
  const onUse = (id: string) => {
    setSelectedModel(id);
    setActiveView("chat");
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--glass-stroke)] px-4 py-3">
        <CookbookIcon className="text-accent" />
        <div className="mr-auto">
          <h1 className="text-sm font-semibold text-ink">Cookbook</h1>
          <p className="text-[11px] text-ink-soft">Models scored against your hardware</p>
        </div>

        <label className="flex items-center gap-2 text-[11px] text-ink-soft">
          <span className="whitespace-nowrap">Context: {ctxLabel(ctx)}</span>
          <input
            type="range"
            min={0}
            max={CTX_STEPS.length - 1}
            step={1}
            value={ctxIdx}
            onChange={(e) => setCtxIdx(Number(e.target.value))}
            aria-label={`Context length: ${ctxLabel(ctx)} tokens`}
            className="w-28 accent-[var(--accent)]"
          />
        </label>

        <button
          onClick={() => refetch()}
          className="rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          {isFetching ? "Scanning…" : "Rescan"}
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {isLoading && <div className="py-10 text-center text-sm text-ink-soft">Scanning hardware…</div>}
        {isError && (
          <div className="py-10 text-center text-sm text-rose-400">
            Couldn&apos;t reach the backend. Is it running on :8000?
          </div>
        )}
        {data && (
          <>
            <HardwareStrip hw={data.hardware} />

            <motion.div layout className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              {data.models.map((m) => (
                <ModelCard key={m.id} m={m} pull={pull} pullState={state[m.id]} onRemove={onRemove} onUse={onUse} />
              ))}
            </motion.div>

            {data.extras.length > 0 && (
              <>
                <div className="px-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                  Installed (not in catalog)
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                  {data.extras.map((m) => (
                    <ModelCard key={m.id} m={m} pull={pull} pullState={state[m.id]} onRemove={onRemove} onUse={onUse} />
                  ))}
                </div>
              </>
            )}

            <p className="pt-1 text-center text-[11px] text-ink-soft/60">
              VRAM estimates are approximate (weights + KV cache + overhead) and use your live free VRAM minus a
              safety margin. Drag the context slider to see fit change.
            </p>
          </>
        )}
      </div>
    </GlassPanel>
  );
}
