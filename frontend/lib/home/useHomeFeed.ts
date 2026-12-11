"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { API_BASE, getJSON } from "@/lib/api";

/**
 * Everything Home shows, composed from endpoints that already exist.
 *
 * No new server state was invented for the feed itself — GILD already persists finished runs,
 * interrupted research, reminders and notifications. The single genuinely new thing is
 * `last-seen`, because nothing recorded when you were last here, and "while you were away" is
 * meaningless without it.
 *
 * Each source is its own query so a slow or failing one degrades that section only; Home never
 * blocks on the slowest call. They share cache keys with the pages they feed, so navigating from
 * Home to Agent doesn't refetch.
 */

export type AgentRun = {
  id: string;
  title: string;
  prompt: string;
  status: "queued" | "running" | "done" | "error" | "cancelled" | "interrupted";
  answer: string;
  task_id?: string;
  created_at: string;
  updated_at: string;
};
export type ResearchSession = {
  id: string;
  title: string;
  turns: number;
  status: string;
  last_run_id: string;
  created_at: string;
  updated_at: string;
};
export type ChatSession = { id: string; title: string; created_at: string; persona_id: string | null };
export type DocMeta = {
  id: string;
  title: string;
  kind: string;
  updated_at: string;
  pinned?: boolean;
  remind_at?: string | null;
};
export type Notif = { id: string; title: string; body: string; source: string; created_at: string };
export type STask = { id: string; title: string; enabled: boolean; last_run: string | null; last_result: string };
/** Matches /api/m/system/activity — the same payload the System panel renders. */
export type Active = { id: string; kind: string; label: string; model: string | null; elapsed_s: number };
export type Activity = { active: Active[] };

const isoLt = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && new Date(a).getTime() < new Date(b).getTime();

export function useHomeFeed() {
  // Read last-seen ONCE and freeze it for the session. If we tracked the live value, the "while
  // you were away" list would empty itself as you looked at it.
  const { data: lastSeenResp, isFetched: lastSeenFetched } = useQuery({
    queryKey: ["last-seen"],
    queryFn: () => getJSON<{ at: string | null }>("/api/kernel/last-seen"),
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const frozen = useRef<string | null | undefined>(undefined);
  if (frozen.current === undefined && lastSeenFetched) frozen.current = lastSeenResp?.at ?? null;
  const lastSeen = frozen.current ?? null;

  // Stamp "now" as soon as we've captured the previous value.
  const stamped = useRef(false);
  useEffect(() => {
    if (!lastSeenFetched || stamped.current) return;
    stamped.current = true;
    void fetch(`${API_BASE}/api/kernel/last-seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => {});
  }, [lastSeenFetched]);

  const runs = useQuery({
    queryKey: ["agent-runs"],
    queryFn: () => getJSON<AgentRun[]>("/api/m/agent/runs"),
    refetchInterval: 5000,
  });
  const research = useQuery({
    queryKey: ["research-runs"],
    queryFn: () => getJSON<ResearchSession[]>("/api/m/research/list"),
  });
  const chats = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: () => getJSON<ChatSession[]>("/api/m/chat/sessions"),
  });
  const docs = useQuery({ queryKey: ["documents"], queryFn: () => getJSON<DocMeta[]>("/api/m/documents/list") });
  const notifs = useQuery({
    queryKey: ["notifications"],
    queryFn: () => getJSON<Notif[]>("/api/kernel/notifications"),
    refetchInterval: 15000,
  });
  const tasks = useQuery({ queryKey: ["stasks"], queryFn: () => getJSON<STask[]>("/api/m/tasks/tasks") });
  const memories = useQuery({ queryKey: ["memory-list"], queryFn: () => getJSON<unknown[]>("/api/m/memory/list") });
  const activity = useQuery({
    queryKey: ["system-activity"],
    queryFn: () => getJSON<Activity>("/api/m/system/activity"),
    refetchInterval: 3000,
  });

  const allRuns = runs.data ?? [];
  const allResearch = research.data ?? [];
  const allDocs = docs.data ?? [];

  // ── needs you: things that are stuck, overdue, or unread ───────────────────
  const stuckRuns = allRuns.filter((r) => r.status === "error" || r.status === "interrupted");
  const stuckResearch = allResearch.filter((r) => r.status === "interrupted" || r.status === "error");
  const now = new Date().toISOString();
  const dueReminders = allDocs.filter((d) => d.remind_at && !isoLt(now, d.remind_at));
  const unread = notifs.data ?? [];

  // ── while you were away: finished since the previous visit ─────────────────
  const finishedRuns = allRuns.filter((r) => r.status === "done" && isoLt(lastSeen, r.updated_at));
  const taskResults = (tasks.data ?? []).filter((t) => t.last_run && isoLt(lastSeen, t.last_run) && t.last_result);

  const counts = {
    chats: chats.data?.length ?? 0,
    docs: allDocs.length,
    memories: memories.data?.length ?? 0,
    runs: allRuns.length,
    research: allResearch.length,
    schedules: (tasks.data ?? []).length,
  };

  // "Has this query settled at least once?" — NOT isLoading. Several of these poll on an
  // interval, and isLoading flips true on every refetch, so a source that never succeeds (backend
  // down) would otherwise pin Home in a permanent loading state and the first-run screen could
  // never appear.
  const settled = [runs, research, chats, docs, notifs, tasks, memories].every((q) => q.isFetched);
  const loading = !settled;

  /** No history at all — Home shows a first-run screen rather than a wall of empty cards. */
  const firstRun =
    !loading &&
    counts.chats === 0 &&
    counts.docs === 0 &&
    counts.runs === 0 &&
    counts.research === 0 &&
    counts.memories === 0;

  return {
    lastSeen,
    loading,
    firstRun,
    counts,
    needsYou: { stuckRuns, stuckResearch, dueReminders, unread },
    away: { finishedRuns, taskResults },
    resume: {
      chat: chats.data?.[0] ?? null,
      doc: [...allDocs].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0] ?? null,
      research: allResearch[0] ?? null,
      run: allRuns[0] ?? null,
    },
    live: activity.data?.active ?? [],
    ready: {
      runs: runs.isFetched,
      research: research.isFetched,
      chats: chats.isFetched,
      docs: docs.isFetched,
      notifs: notifs.isFetched,
    },
  };
}
