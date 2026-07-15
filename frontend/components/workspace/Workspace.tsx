"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";

import { AgentPanel } from "@/components/agent/AgentPanel";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { ComparePanel } from "@/components/compare/ComparePanel";
import { CookbookPanel } from "@/components/cookbook/CookbookPanel";
import { DocumentsPanel } from "@/components/documents/DocumentsPanel";
import { MemoryPanel } from "@/components/memory/MemoryPanel";
import { ResearchPanel } from "@/components/research/ResearchPanel";
import { SystemPanel } from "@/components/system/SystemPanel";
import { TasksPanel } from "@/components/tasks/TasksPanel";
import { ScreenSagePanel } from "@/components/vision/ScreenSagePanel";
import { VoicePanel } from "@/components/voice/VoicePanel";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Globe } from "@/components/icons";
import { getJSON } from "@/lib/api";
import { useUI } from "@/store/ui";

function panelFor(view: string) {
  switch (view) {
    case "agent":
      return <AgentPanel />;
    case "cookbook":
      return <CookbookPanel />;
    case "memory":
      return <MemoryPanel />;
    case "compare":
      return <ComparePanel />;
    case "documents":
      return <DocumentsPanel />;
    case "tasks":
      return <TasksPanel />;
    case "research":
      return <ResearchPanel />;
    case "vision":
      return <ScreenSagePanel />;
    case "voice":
      return <VoicePanel />;
    case "system":
      return <SystemPanel />;
    default:
      return <ChatPanel />;
  }
}

type NavModule = { id: string; title: string; requires_network?: boolean };

/** Shown in place of a network-required panel while Offline mode is on (fully reversible). */
function OfflinePlaceholder({ title }: { title: string }) {
  return (
    <GlassPanel className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-3xl" style={{ background: "var(--accent-soft)" }}>
        <Globe className="text-accent" size={30} />
      </div>
      <div>
        <h2 className="text-xl font-semibold text-ink">{title} needs an internet connection</h2>
        <p className="mt-1 max-w-md text-sm text-ink-soft">
          You&apos;re in Offline mode, so this feature is paused. Flip the Network switch in the sidebar to go
          back online.
        </p>
      </div>
    </GlassPanel>
  );
}

export function Workspace() {
  const view = useUI((s) => s.activeView);
  const { data: mods = [] } = useQuery({
    queryKey: ["modules"],
    queryFn: () => getJSON<NavModule[]>("/api/kernel/modules"),
    staleTime: 60_000,
  });
  const { data: net } = useQuery({
    queryKey: ["network"],
    queryFn: () => getJSON<{ offline: boolean }>("/api/kernel/network"),
  });
  const activeMod = mods.find((m) => m.id === view);
  const blocked = !!net?.offline && !!activeMod?.requires_network;

  // Panels are statically imported (no lazy chunk), so the keyed re-mount animates with content
  // present on the very first visit. `key` remounts on view change → the enter transition runs;
  // the panel is an in-flow h-full child so it always fills <main>.
  return (
    <motion.div
      key={blocked ? `${view}-offline` : view}
      className="h-full"
      initial={{ opacity: 0, y: 10, scale: 0.995 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
    >
      {blocked ? <OfflinePlaceholder title={activeMod?.title ?? "This page"} /> : panelFor(view)}
    </motion.div>
  );
}
