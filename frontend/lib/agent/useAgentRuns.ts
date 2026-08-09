"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { API_BASE, getJSON, postJSON } from "@/lib/api";

export type AgentRunMeta = {
  id: string;
  title: string;
  prompt: string;
  model: string | null;
  status: "queued" | "running" | "done" | "error" | "cancelled" | "interrupted";
  error: string | null;
  answer: string;
  continue_from: string | null;
  task_id?: string; // set when a schedule produced this run
  created_at: string;
  updated_at: string;
};

const KEY = ["agent-runs"];

/** The server-owned run list (queue + history), polled while the panel is open. */
export function useAgentRuns() {
  const qc = useQueryClient();

  const { data: runs = [], isLoading } = useQuery({
    queryKey: KEY,
    queryFn: () => getJSON<AgentRunMeta[]>("/api/m/agent/runs"),
    refetchInterval: 2500,
  });

  const enqueue = useMutation({
    mutationFn: (body: {
      prompt: string;
      model?: string | null;
      options?: Record<string, unknown>;
      continue_from?: string | null;
    }) => postJSON<AgentRunMeta>("/api/m/agent/runs", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => fetch(`${API_BASE}/api/m/agent/runs/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: KEY });

  return { runs, isLoading, enqueue, remove, refresh };
}
