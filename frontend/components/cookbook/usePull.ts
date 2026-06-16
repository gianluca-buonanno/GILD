"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";
import { parseSSE } from "@/lib/streaming/parseSSE";

export type PullState = {
  pct: number | null;
  status: string;
  active: boolean;
  done?: boolean;
  error?: string;
};

type PullFrame = {
  type: "progress" | "done" | "error";
  status?: string;
  percent?: number | null;
  message?: string;
};

/** One-click model pull with live SSE progress, keyed by model id. */
export function useModelPull(onDone?: (id: string) => void) {
  const [state, setState] = useState<Record<string, PullState>>({});
  const ctrls = useRef<Record<string, AbortController>>({});

  const pull = useCallback(
    async (id: string) => {
      if (ctrls.current[id]) return; // a pull for this id is already in flight
      const ctrl = new AbortController();
      ctrls.current[id] = ctrl;
      setState((s) => ({ ...s, [id]: { pct: 0, status: "starting…", active: true } }));
      try {
        const res = await fetch(`${API_BASE}/api/m/cookbook/pull`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: id }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        for await (const frame of parseSSE(res)) {
          const f = frame as unknown as PullFrame;
          if (f.type === "progress") {
            setState((s) => ({
              ...s,
              [id]: {
                pct: f.percent ?? s[id]?.pct ?? null,
                status: f.status ?? "",
                active: true,
              },
            }));
          } else if (f.type === "done") {
            setState((s) => ({ ...s, [id]: { pct: 100, status: "done", active: false, done: true } }));
            onDone?.(id);
          } else if (f.type === "error") {
            setState((s) => ({
              ...s,
              [id]: { pct: null, status: "error", active: false, error: f.message },
            }));
          }
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") {
          setState((s) => ({
            ...s,
            [id]: { pct: null, status: "error", active: false, error: err?.message },
          }));
        }
      } finally {
        delete ctrls.current[id];
      }
    },
    [onDone],
  );

  // Abort any in-flight pulls if the Cookbook panel unmounts.
  useEffect(() => () => Object.values(ctrls.current).forEach((c) => c.abort()), []);

  return { state, pull };
}
