"use client";

import { useQuery } from "@tanstack/react-query";

import { getJSON } from "@/lib/api";

type Caps = {
  offline: boolean;
  ollama: boolean;
  providers: { id: string; label: string; up: boolean; requires_network: boolean }[];
};

export function CapabilityBadge() {
  const { data } = useQuery({
    queryKey: ["capabilities"],
    queryFn: () => getJSON<Caps>("/api/kernel/capabilities"),
    refetchInterval: 15_000,
  });

  const up = data?.ollama ?? false;

  return (
    <div className="tile flex items-center gap-2 px-3 py-1.5 text-xs text-ink-soft">
      <span
        className="h-2 w-2 rounded-full"
        style={{
          background: up ? "var(--ok)" : "var(--danger)",
          boxShadow: up ? "0 0 8px var(--ok)" : "0 0 8px var(--danger)",
        }}
      />
      <span className="hidden sm:inline">{up ? "Ollama online" : "Ollama offline"}</span>
    </div>
  );
}
