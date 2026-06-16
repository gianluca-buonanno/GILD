"use client";

import { useQuery } from "@tanstack/react-query";

import { getJSON } from "@/lib/api";
import { useUI } from "@/store/ui";

export type InstalledModel = {
  id: string;
  name: string;
  role?: string;
  classification: string;
  gpu_layers: number;
  ctx: number | null;
  curated?: boolean;
  installed?: boolean;
};

type CatalogResp = { models: InstalledModel[]; extras: InstalledModel[] };

/**
 * Resolves the active chat model from the persisted selection + live installed models,
 * and derives the Ollama serve options (explicit num_gpu/num_ctx for hybrid models so the
 * Cookbook's fit math is actually enforced at serve time).
 */
export function useChatModel() {
  const selected = useUI((s) => s.selectedModel);
  const setModel = useUI((s) => s.setSelectedModel);

  const { data } = useQuery({
    // ctx 8192 keeps this query in the same cache family as the Cookbook (prefix invalidation).
    queryKey: ["cookbook-catalog", 8192],
    queryFn: () => getJSON<CatalogResp>("/api/m/cookbook/catalog?ctx=8192"),
  });

  const installed: InstalledModel[] = data
    ? [...data.models.filter((m) => m.installed), ...data.extras]
    : [];
  const ids = installed.map((m) => m.id);

  const fallback =
    installed.find((m) => m.role === "default")?.id ?? installed[0]?.id ?? "llama3.2:3b";
  const model = selected && ids.includes(selected) ? selected : fallback;

  const entry = installed.find((m) => m.id === model);
  const options: Record<string, number> =
    entry && entry.classification === "hybrid_offload"
      ? { num_gpu: entry.gpu_layers, num_ctx: entry.ctx ?? 8192 }
      : {};

  return { model, entry, options, installed, setModel, ready: !!data };
}
