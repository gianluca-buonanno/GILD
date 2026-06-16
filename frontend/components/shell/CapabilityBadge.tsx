"use client";

import { useQuery } from "@tanstack/react-query";

import { getJSON } from "@/lib/api";
import { cn } from "@/lib/cn";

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
        className={cn("h-2 w-2 rounded-full", up ? "bg-emerald-400" : "bg-rose-400")}
        style={{ boxShadow: up ? "0 0 8px #34d399" : "0 0 8px #fb7185" }}
      />
      <span className="hidden sm:inline">{up ? "Ollama online" : "Ollama offline"}</span>
    </div>
  );
}
