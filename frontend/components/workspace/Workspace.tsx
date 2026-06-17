"use client";

import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";

import { ChatPanel } from "@/components/chat/ChatPanel";
import { useUI } from "@/store/ui";

// Lazy-load non-default module panels so the initial bundle stays lean.
const CookbookPanel = dynamic(
  () => import("@/components/cookbook/CookbookPanel").then((m) => ({ default: m.CookbookPanel })),
  { ssr: false },
);
const MemoryPanel = dynamic(
  () => import("@/components/memory/MemoryPanel").then((m) => ({ default: m.MemoryPanel })),
  { ssr: false },
);
const AgentPanel = dynamic(
  () => import("@/components/agent/AgentPanel").then((m) => ({ default: m.AgentPanel })),
  { ssr: false },
);
const ComparePanel = dynamic(
  () => import("@/components/compare/ComparePanel").then((m) => ({ default: m.ComparePanel })),
  { ssr: false },
);
const DocumentsPanel = dynamic(
  () => import("@/components/documents/DocumentsPanel").then((m) => ({ default: m.DocumentsPanel })),
  { ssr: false },
);
const NotesPanel = dynamic(
  () => import("@/components/notes/NotesPanel").then((m) => ({ default: m.NotesPanel })),
  { ssr: false },
);
const TasksPanel = dynamic(
  () => import("@/components/tasks/TasksPanel").then((m) => ({ default: m.TasksPanel })),
  { ssr: false },
);
const ResearchPanel = dynamic(
  () => import("@/components/research/ResearchPanel").then((m) => ({ default: m.ResearchPanel })),
  { ssr: false },
);
const LibraryPanel = dynamic(
  () => import("@/components/library/LibraryPanel").then((m) => ({ default: m.LibraryPanel })),
  { ssr: false },
);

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
    case "notes":
      return <NotesPanel />;
    case "tasks":
      return <TasksPanel />;
    case "research":
      return <ResearchPanel />;
    case "library":
      return <LibraryPanel />;
    default:
      return <ChatPanel />;
  }
}

export function Workspace() {
  const view = useUI((s) => s.activeView);
  return (
    <div className="relative h-full">
      <AnimatePresence initial={false}>
        <motion.div
          key={view}
          className="absolute inset-0"
          initial={{ opacity: 0, y: 12, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.99 }}
          transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        >
          {panelFor(view)}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
