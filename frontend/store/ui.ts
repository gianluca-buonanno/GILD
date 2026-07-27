import { create } from "zustand";
import { persist } from "zustand/middleware";

type UIState = {
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  toggleSidebar: () => void;
  activeView: string;
  setActiveView: (id: string) => void;
  selectedModel: string | null; // chosen chat model (persisted)
  setSelectedModel: (id: string) => void;
  aiState: "idle" | "thinking" | "executing"; // drives the brand mark's personality (session only)
  setAiState: (s: "idle" | "thinking" | "executing") => void;
};

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      sidebarOpen: false,
      setSidebarOpen: (v) => set({ sidebarOpen: v }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      activeView: "chat",
      setActiveView: (id) => set({ activeView: id }),
      selectedModel: null,
      setSelectedModel: (id) => set({ selectedModel: id }),
      aiState: "idle",
      setAiState: (s) => set((p) => (p.aiState === s ? p : { aiState: s })),
    }),
    {
      name: "gild-ui",
      // Only the model choice persists across reloads; view/sidebar reset each session.
      partialize: (s) => ({ selectedModel: s.selectedModel }),
    },
  ),
);
