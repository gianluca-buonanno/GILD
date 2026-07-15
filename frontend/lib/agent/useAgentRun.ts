"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE, postJSON } from "@/lib/api";
import type { Frame } from "@/lib/streaming/frames";
import { parseSSE } from "@/lib/streaming/parseSSE";

export type TextStep = { kind: "text"; text: string; agent: string | null };
export type NoteStep = { kind: "note"; text: string; agent: string | null };
export type ToolStep = {
  kind: "tool";
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: string | null;
  done: boolean;
  approval?: "pending" | "approved" | "denied";
  summary?: string | null;
  risk?: string | null;
  agent: string | null;
};
export type Step = TextStep | NoteStep | ToolStep;

export type Vitals = {
  step: number;
  maxSteps: number;
  ctxTokens: number | null;
  ctxBudget: number | null;
  model: string | null;
};

/**
 * Attaches to a server-owned agent run: replays its persisted event log, then streams live
 * frames. Tokens are rAF-batched per agent-tag (main vs subagents) so fast streams never
 * thrash React. Detaching (tab switch) never kills the run — it's the server's.
 */
export function useAgentRun(runId: string | null) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [vitals, setVitals] = useState<Vitals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false); // stream currently attached

  const abortRef = useRef<AbortController | null>(null);
  const bufRef = useRef<Map<string | null, string>>(new Map());
  const rafRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    rafRef.current = null;
    const bufs = bufRef.current;
    if (bufs.size === 0) return;
    const entries = [...bufs.entries()];
    bufs.clear();
    setSteps((prev) => {
      let next = prev;
      for (const [agent, chunk] of entries) {
        if (!chunk) continue;
        const last = next[next.length - 1];
        if (last && last.kind === "text" && last.agent === agent) {
          next = [...next.slice(0, -1), { ...last, text: last.text + chunk }];
        } else {
          next = [...next, { kind: "text", text: chunk, agent }];
        }
      }
      return next;
    });
  }, []);

  const schedule = useCallback(() => {
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(flush);
  }, [flush]);

  const cancelRaf = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    cancelRaf();
    bufRef.current.clear();
    setSteps([]);
    setVitals(null);
    setError(null);
    if (!runId) return;

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLive(true);

    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/m/agent/runs/${runId}/stream`, {
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        for await (const raw of parseSSE(res)) {
          const f = raw as Frame;
          const agent = ("agent" in f ? f.agent : null) ?? null;
          if (f.type === "token") {
            bufRef.current.set(agent, (bufRef.current.get(agent) ?? "") + (f.content ?? ""));
            schedule();
          } else if (f.type === "tool_call") {
            cancelRaf();
            flush();
            setSteps((prev) => [
              ...prev,
              { kind: "tool", id: f.id, name: f.name, args: f.args ?? {}, done: false, agent },
            ]);
          } else if (f.type === "approval_request") {
            setSteps((prev) =>
              prev.map((s) =>
                s.kind === "tool" && s.id === f.call_id
                  ? { ...s, approval: "pending", summary: f.summary, risk: f.risk }
                  : s,
              ),
            );
          } else if (f.type === "tool_result") {
            setSteps((prev) =>
              prev.map((s) =>
                s.kind === "tool" && s.id === f.id
                  ? {
                      ...s,
                      result: f.result,
                      error: f.error,
                      done: true,
                      // the server result is authoritative — it overrides optimistic UI state
                      approval: f.error?.startsWith("denied")
                        ? "denied"
                        : s.approval
                          ? "approved"
                          : s.approval,
                    }
                  : s,
              ),
            );
          } else if (f.type === "progress") {
            cancelRaf();
            flush();
            setSteps((prev) => [...prev, { kind: "note", text: f.status, agent }]);
          } else if (f.type === "vitals") {
            setVitals({
              step: f.step,
              maxSteps: f.max_steps,
              ctxTokens: f.ctx_tokens,
              ctxBudget: f.ctx_budget,
              model: f.model,
            });
          } else if (f.type === "error") {
            setError(f.message);
          }
          // "done" ends the stream server-side; the runs list poll picks up final status.
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "stream failed");
      } finally {
        cancelRaf();
        flush();
        setLive(false);
      }
    })();

    return () => {
      ctrl.abort();
      cancelRaf();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const approve = useCallback(
    async (callId: string, approved: boolean, always = false) => {
      setSteps((prev) =>
        prev.map((s) =>
          s.kind === "tool" && s.id === callId
            ? { ...s, approval: approved ? "approved" : "denied" }
            : s,
        ),
      );
      const revert = () => {
        setSteps((prev) =>
          prev.map((s) => (s.kind === "tool" && s.id === callId ? { ...s, approval: "pending" } : s)),
        );
      };
      try {
        const res = await postJSON<{ ok: boolean }>("/api/m/agent/approve", {
          call_id: callId,
          approved,
          always,
        });
        if (!res.ok) revert(); // gate already resolved/timed out server-side — re-show the buttons
      } catch {
        revert();
        setError("Couldn't reach the approval endpoint — try again.");
      }
    },
    [],
  );

  const steer = useCallback(
    async (text: string) => {
      if (!runId) throw new Error("no run selected");
      await postJSON(`/api/m/agent/runs/${runId}/steer`, { text });
    },
    [runId],
  );

  const cancel = useCallback(async () => {
    if (!runId) return;
    try {
      await postJSON(`/api/m/agent/runs/${runId}/cancel`, {});
    } catch {
      setError("Couldn't reach the server to stop the run.");
    }
  }, [runId]);

  return { steps, vitals, error, live, approve, steer, cancel };
}
