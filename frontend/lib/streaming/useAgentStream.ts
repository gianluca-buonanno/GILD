"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type ToolStep = {
  kind: "tool";
  id: string;
  name: string;
  args: Record<string, unknown>;
  approval?: "pending" | "approved" | "denied";
  result?: unknown;
  error?: string | null;
  done?: boolean;
};
export type TextStep = { kind: "text"; text: string };
export type Step = ToolStep | TextStep;

type AnyFrame = {
  type: string;
  content?: string;
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
  call_id?: string;
  result?: unknown;
  error?: string | null;
  message?: string;
  status?: string;
};

export function useAgentStream(model?: string) {
  const [task, setTask] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(
    async (content: string) => {
      if (running || !content.trim()) return;
      setTask(content);
      setSteps([]);
      setError(null);
      setNotice(null);
      setRunning(true);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/agent/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content, model }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        for await (const frame of parseSSE(res)) {
          const f = frame as unknown as AnyFrame;
          if (f.type === "token") {
            setSteps((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.kind === "text") {
                const copy = prev.slice();
                copy[copy.length - 1] = { kind: "text", text: last.text + (f.content ?? "") };
                return copy;
              }
              return [...prev, { kind: "text", text: f.content ?? "" }];
            });
          } else if (f.type === "tool_call") {
            setSteps((prev) => [
              ...prev,
              { kind: "tool", id: f.id ?? "", name: f.name ?? "", args: f.args ?? {} },
            ]);
          } else if (f.type === "approval_request") {
            setSteps((prev) =>
              prev.map((s) =>
                s.kind === "tool" && s.id === f.call_id ? { ...s, approval: "pending" } : s,
              ),
            );
          } else if (f.type === "tool_result") {
            setSteps((prev) =>
              prev.map((s) =>
                s.kind === "tool" && s.id === f.id
                  ? { ...s, result: f.result, error: f.error ?? null, done: true }
                  : s,
              ),
            );
          } else if (f.type === "progress") {
            setNotice(f.status ?? null);
          } else if (f.type === "error") {
            setError(f.message ?? "agent error");
          }
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "agent failed");
      } finally {
        setRunning(false);
        abortRef.current = null;
      }
    },
    [running, model],
  );

  const approve = useCallback(async (callId: string, approved: boolean) => {
    setSteps((prev) =>
      prev.map((s) =>
        s.kind === "tool" && s.id === callId
          ? { ...s, approval: approved ? "approved" : "denied" }
          : s,
      ),
    );
    await fetch(`${API_BASE}/api/m/agent/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call_id: callId, approved }),
    });
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  // Abort the in-flight stream if the panel unmounts (e.g. switching tabs).
  useEffect(() => () => abortRef.current?.abort(), []);

  return { task, steps, running, error, notice, run, approve, stop };
}
