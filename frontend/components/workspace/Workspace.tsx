"use client";

import { motion } from "motion/react";

import { AgentPanel } from "@/components/agent/AgentPanel";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { ComparePanel } from "@/components/compare/ComparePanel";
import { CookbookPanel } from "@/components/cookbook/CookbookPanel";
import { DocumentsPanel } from "@/components/documents/DocumentsPanel";
import { LibraryPanel } from "@/components/library/LibraryPanel";
import { MemoryPanel } from "@/components/memory/MemoryPanel";
import { NotesPanel } from "@/components/notes/NotesPanel";
import { ResearchPanel } from "@/components/research/ResearchPanel";
import { SystemPanel } from "@/components/system/SystemPanel";
import { TasksPanel } from "@/components/tasks/TasksPanel";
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
    case "notes":
      return <NotesPanel />;
    case "tasks":
      return <TasksPanel />;
    case "research":
      return <ResearchPanel />;
    case "library":
      return <LibraryPanel />;
    case "system":
      return <SystemPanel />;
    default:
      return <ChatPanel />;
  }
}

export function Workspace() {
  const view = useUI((s) => s.activeView);
  // Panels are statically imported (no lazy chunk), so the keyed re-mount animates with content
  // present on the very first visit. `key={view}` remounts on tab change → the enter transition
  // runs each time; the panel is an in-flow h-full child so it always fills <main>.
  return (
    <motion.div
      key={view}
      className="h-full"
      initial={{ opacity: 0, y: 10, scale: 0.995 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
    >
      {panelFor(view)}
    </motion.div>
  );
}
