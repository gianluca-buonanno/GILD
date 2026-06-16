"use client";

import dynamic from "next/dynamic";

import { ChatPanel } from "@/components/chat/ChatPanel";
import { useUI } from "@/store/ui";

// Lazy-load non-default module panels so the initial bundle stays lean.
const CookbookPanel = dynamic(
  () => import("@/components/cookbook/CookbookPanel").then((m) => ({ default: m.CookbookPanel })),
  { ssr: false },
);

export function Workspace() {
  const view = useUI((s) => s.activeView);

  switch (view) {
    case "cookbook":
      return <CookbookPanel />;
    default:
      return <ChatPanel />;
  }
}
