"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";

import { GlassPanel } from "@/components/glass/GlassPanel";
import { Sparkles, iconFor } from "@/components/icons";
import { ThemeStudio } from "@/components/theme/ThemeStudio";
import { getJSON } from "@/lib/api";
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

// Roadmap preview — purely visual; live items come from the module registry.
const COMING_SOON = [{ id: "calendar", title: "Calendar" }];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { data: mods = [] } = useQuery({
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

  return (
    <GlassPanel className="flex h-full w-[270px] flex-col gap-1 p-3">
      <div className="flex items-center gap-3 px-2 pb-3 pt-1">
        <span
          className="grid h-9 w-9 place-items-center rounded-xl text-white shadow-[var(--shadow-soft)]"
          style={{ background: "var(--bubble-user)" }}
        >
          <Sparkles />
        </span>
        <div className="text-lg font-semibold leading-none text-ink">GILD</div>
      </div>

      <nav className="flex flex-col gap-1">
        {mods.length === 0 && (
          <div className="px-3 py-2 text-[12px] text-ink-soft">Connecting to GILD…</div>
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

      <div className="mt-5 px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
        Coming soon
      </div>
      <div className="flex flex-col gap-0.5">
        {COMING_SOON.map((s) => {
          const Icon = iconFor(s.id);
          return (
            <div
              key={s.id}
              className="flex items-center gap-3 rounded-2xl px-3 py-2 text-sm text-ink-soft/55"
            >
              <Icon />
              <span>{s.title}</span>
            </div>
          );
        })}
      </div>

      {/* Footer controls — relocated here from the old top bar. */}
      <div className="mt-auto flex flex-col gap-2 border-t border-[var(--glass-stroke)] pt-3">
        <div className="w-fit">
          <NetworkToggle />
        </div>
        <div className="flex items-center justify-between gap-2">
          <CapabilityBadge />
          <ThemeStudio />
        </div>
      </div>
    </GlassPanel>
  );
}
