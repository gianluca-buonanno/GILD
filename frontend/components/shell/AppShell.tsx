"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";

import { GildMark } from "@/components/brand/GildMark";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Menu } from "@/components/icons";
import { BackgroundFX } from "@/components/theme/BackgroundFX";
import { SMOOTH } from "@/lib/motion";
import { useUI } from "@/store/ui";

import { NotificationsWatcher } from "./NotificationsWatcher";
import { Sidebar } from "./Sidebar";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { sidebarOpen, setSidebarOpen, toggleSidebar } = useUI();

  // Close the mobile nav drawer on Escape.
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen, setSidebarOpen]);

  return (
    <div className="flex h-[100dvh] w-full gap-3 p-3 md:p-4">
      <BackgroundFX />
      {/* Desktop sidebar */}
      <div className="hidden shrink-0 md:block">
        <Sidebar />
      </div>

      {/* Mobile drawer */}
      <AnimatePresence>
        {sidebarOpen && (
          <>
            <motion.div
              className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm md:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSidebarOpen(false)}
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
              className="fixed left-0 top-0 z-50 h-full p-3 md:hidden"
              initial={{ x: -300 }}
              animate={{ x: 0 }}
              exit={{ x: -300 }}
              transition={SMOOTH}
            >
              <Sidebar onNavigate={() => setSidebarOpen(false)} />
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {/* Mobile-only bar — opens the nav drawer (controls live in the sidebar). */}
        <GlassPanel className="flex items-center gap-3 px-3 py-2 md:hidden">
          <button
            aria-label="Open menu"
            onClick={toggleSidebar}
            className="grid h-9 w-9 place-items-center rounded-full border border-[var(--glass-stroke)] text-ink"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            <Menu />
          </button>
          <div className="flex items-center gap-2 font-semibold text-ink">
            <GildMark className="text-accent" />
            GILD
          </div>
        </GlassPanel>

        <main className="min-h-0 flex-1">{children}</main>
      </div>

      <NotificationsWatcher />
    </div>
  );
}
