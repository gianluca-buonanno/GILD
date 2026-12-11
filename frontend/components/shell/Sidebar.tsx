"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";

import { GildMark } from "@/components/brand/GildMark";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { iconFor, Settings as SettingsIcon } from "@/components/icons";
import { RecordingIndicator } from "@/components/voice/RecordingIndicator";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";
import { useUI } from "@/store/ui";

import { CapabilityBadge } from "./CapabilityBadge";
import { NetworkToggle } from "./NetworkToggle";

type NavModule = {
  id: string;
  title: string;
  icon: string;
  route: string;
  group: string;
  order: number;
  requires_network?: boolean;
};

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const {
    data: mods = [],
    isError: navFailed,
    refetch: retryNav,
  } = useQuery({
    queryKey: ["modules"],
    queryFn: () => getJSON<NavModule[]>("/api/kernel/modules"),
    retry: 5,
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    refetchOnReconnect: true,
    // Keep polling until the nav is populated, so a transient backend blip self-heals.
    refetchInterval: (q) => (q.state.data && q.state.data.length > 0 ? false : 4000),
  });
  const { data: net } = useQuery({
    queryKey: ["network"],
    queryFn: () => getJSON<{ offline: boolean; locked: boolean }>("/api/kernel/network"),
  });
  const offline = !!net?.offline;
  const activeView = useUI((s) => s.activeView);
  const setActiveView = useUI((s) => s.setActiveView);
  const aiState = useUI((s) => s.aiState);

  return (
    <GlassPanel className="flex h-full w-[270px] flex-col gap-1 p-3">
      <div className="flex items-center gap-3 px-2 pb-3 pt-1">
        <span
          className="grid h-9 w-9 place-items-center rounded-xl text-white shadow-[var(--shadow-soft)]"
          style={{ background: "var(--bubble-user)" }}
        >
          <GildMark size={22} state={aiState} />
        </span>
        <div className="text-lg font-semibold leading-none text-ink">GILD</div>
      </div>

      <nav className="flex flex-col gap-1">
        {/* An empty nav means the API is unreachable. "Connecting…" forever hid WHY — most often
            the page was opened on an origin the backend doesn't serve (e.g. `next dev`'s Network
            URL) rather than the backend being down. Name the target so it's diagnosable. */}
        {mods.length === 0 && !navFailed && (
          <div className="px-3 py-2 text-[12px] text-ink-soft">Connecting to GILD…</div>
        )}
        {mods.length === 0 && navFailed && (
          <div className="space-y-1.5 px-3 py-2">
            <div className="text-[12px] font-medium" style={{ color: "var(--warn)" }}>
              Can&apos;t reach the GILD backend
            </div>
            <div className="break-all text-[11px] leading-snug text-ink-soft">
              Tried <span className="text-ink">{API_BASE || window.location.origin}</span>
              {API_BASE && window.location.origin !== API_BASE && (
                <> from <span className="text-ink">{window.location.origin}</span></>
              )}
            </div>
            <div className="text-[11px] leading-snug text-ink-soft">
              Start it with <span className="text-ink">./tasks.ps1 backend</span>, or open GILD at{" "}
              <span className="text-ink">http://127.0.0.1:3000</span>.
            </div>
            <button
              onClick={() => void retryNav()}
              className="rounded-lg border px-2 py-1 text-[11px] transition-colors hover:bg-[var(--accent-soft)]"
              style={{ borderColor: "var(--glass-stroke)", color: "var(--text-secondary)" }}
            >
              Retry
            </button>
          </div>
        )}
        {mods.map((m) => {
          const Icon = iconFor(m.icon);
          const isActive = activeView === m.id;
          // Only modules whose core needs the internet (e.g. Deep Research) are blocked offline.
          if (offline && m.requires_network) {
            return (
              <div
                key={m.id}
                title="Needs an internet connection — unavailable in Offline mode"
                aria-disabled="true"
                className="relative flex cursor-not-allowed select-none items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium text-ink opacity-40"
              >
                <span className="text-accent">
                  <Icon />
                </span>
                <span className="flex-1">{m.title}</span>
                <span className="rounded-full border border-[var(--glass-stroke)] px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-ink-soft/70">
                  needs net
                </span>
              </div>
            );
          }
          return (
            <motion.button
              key={m.id}
              onClick={() => {
                setActiveView(m.id);
                onNavigate?.();
              }}
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.98 }}
              transition={SNAPPY}
              className="relative flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium text-ink hover:bg-[var(--glass-fill-strong)]"
            >
              {isActive && (
                <motion.span
                  layoutId="nav-pill"
                  transition={SNAPPY}
                  className="absolute inset-0 rounded-2xl border border-[var(--glass-stroke)]"
                  style={{ background: "var(--accent-soft)" }}
                />
              )}
              <span className="relative z-10 text-accent">
                <Icon />
              </span>
              <span className="relative z-10">{m.title}</span>
            </motion.button>
          );
        })}
      </nav>

      {/* Footer controls — relocated here from the old top bar. */}
      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--glass-stroke)] pt-3">
        {/* Capture outlives the panel that started it, so the only place a live mic can always be
            seen (and stopped) is the shell. */}
        <RecordingIndicator />
        <div className="w-fit">
          <NetworkToggle />
        </div>
        <div className="flex items-center justify-between gap-2">
          <CapabilityBadge />
          {/* Settings is reached by the gear rather than a seventh nav item — it's configuration,
              not a place you work. Theme editing lives inside it now. */}
          <motion.button
            aria-label="Settings"
            title="Settings"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.95 }}
            transition={SNAPPY}
            onClick={() => {
              setActiveView("settings");
              onNavigate?.();
            }}
            className="grid h-9 w-9 place-items-center rounded-full border text-ink"
            style={{
              background: activeView === "settings" ? "var(--accent-soft)" : "var(--glass-fill-strong)",
              borderColor: activeView === "settings" ? "var(--accent)" : "var(--glass-stroke)",
            }}
          >
            <SettingsIcon size={17} />
          </motion.button>
        </div>
      </div>
    </GlassPanel>
  );
}
