"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type Column = {
  model: string;
  text: string;
  running: boolean;
  error: string | null;
};

/** Fan out N independent compare streams (one per model). One failing never affects the others. */
export function useCompare() {
  const [columns, setColumns] = useState<Column[]>([]);
  const [running, setRunning] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [winner, setWinner] = useState<number | null>(null);
  const abortRefs = useRef<AbortController[]>([]);

  const run = useCallback(
    async (prompt: string, models: string[]) => {
      if (running || !prompt.trim() || models.length === 0) return;
      setRevealed(false);
      setWinner(null);
      setColumns(models.map((m) => ({ model: m, text: "", running: true, error: null })));
      setRunning(true);
      abortRefs.current = models.map(() => new AbortController());

      await Promise.all(
        models.map(async (model, i) => {
          try {
            const res = await fetch(`${API_BASE}/api/m/compare/stream`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt, model }),
              signal: abortRefs.current[i].signal,
            });
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
            for await (const frame of parseSSE(res)) {
              const f = frame as unknown as { type: string; content?: string; message?: string };
              if (f.type === "token") {
                setColumns((prev) =>
                  prev.map((c, j) => (j === i ? { ...c, text: c.text + (f.content ?? "") } : c)),
                );
              } else if (f.type === "error") {
                setColumns((prev) =>
                  prev.map((c, j) => (j === i ? { ...c, error: f.message ?? "error" } : c)),
                );
              }
            }
          } catch (e) {
            const err = e as { name?: string; message?: string };
            if (err?.name !== "AbortError") {
              setColumns((prev) =>
                prev.map((c, j) => (j === i ? { ...c, error: err?.message ?? "failed" } : c)),
              );
            }
          } finally {
            setColumns((prev) => prev.map((c, j) => (j === i ? { ...c, running: false } : c)));
          }
        }),
      );
      setRunning(false);
    },
    [running],
  );

  const stop = useCallback(() => abortRefs.current.forEach((c) => c.abort()), []);
  const reset = useCallback(() => {
    abortRefs.current.forEach((c) => c.abort());
    setColumns([]);
    setWinner(null);
    setRevealed(false);
  }, []);

  // Abort all fan-out streams if the panel unmounts (e.g. switching tabs).
  useEffect(() => () => abortRefs.current.forEach((c) => c.abort()), []);

  return { columns, running, revealed, winner, setRevealed, setWinner, run, stop, reset };
}
