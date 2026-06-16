"use client";

import { AnimatePresence, motion } from "motion/react";

import { SMOOTH } from "@/lib/motion";
import { useUI } from "@/store/ui";

import { NotificationsWatcher } from "./NotificationsWatcher";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { sidebarOpen, setSidebarOpen } = useUI();

  return (
    <div className="flex h-[100dvh] w-full gap-3 p-3 md:p-4">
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
        <Topbar />
        <main className="min-h-0 flex-1">{children}</main>
      </div>

      <NotificationsWatcher />
    </div>
  );
}
