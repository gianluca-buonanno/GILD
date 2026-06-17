"use client";

import { GlassPanel } from "@/components/glass/GlassPanel";
import { Menu, Sparkles } from "@/components/icons";
import { ThemeStudio } from "@/components/theme/ThemeStudio";
import { useUI } from "@/store/ui";

import { CapabilityBadge } from "./CapabilityBadge";
import { NetworkToggle } from "./NetworkToggle";

export function Topbar() {
  const toggleSidebar = useUI((s) => s.toggleSidebar);

  return (
    <GlassPanel className="flex items-center gap-3 px-3 py-2">
      <button
        aria-label="Open menu"
        onClick={toggleSidebar}
        className="grid h-9 w-9 place-items-center rounded-full border border-[var(--glass-stroke)] text-ink md:hidden"
        style={{ background: "var(--glass-fill-strong)" }}
      >
        <Menu />
      </button>

      <div className="flex items-center gap-2 font-semibold text-ink md:hidden">
        <Sparkles className="text-accent" />
        GILD
      </div>

      <div className="ml-auto flex items-center gap-2">
        <CapabilityBadge />
        <NetworkToggle />
        <ThemeStudio />
      </div>
    </GlassPanel>
  );
}
