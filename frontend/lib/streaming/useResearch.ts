"use client";

import { useCallback, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type RStep = { kind: string; title: string; detail: string };

export function useResearch() {
  const [steps, setSteps] = useState<RStep[]>([]);
  const [report, setReport] = useState("");
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const consume = useCallback(async (res: Response) => {
    for await (const frame of parseSSE(res)) {
      const e = frame as unknown as {
        type: string;
        run_id?: string;
        kind?: string;
        title?: string;
        detail?: string;
        content?: string;
        message?: string;
      };
      if (e.type === "run") setRunId(e.run_id ?? null);
      else if (e.type === "step")
        setSteps((p) => [...p, { kind: e.kind ?? "", title: e.title ?? "", detail: e.detail ?? "" }]);
      else if (e.type === "token") setReport((p) => p + (e.content ?? ""));
      else if (e.type === "report") setReport(e.content ?? "");
      else if (e.type === "error") setError(e.message ?? "error");
    }
  }, []);

  const run = useCallback(
    async (query: string) => {
      if (running || !query.trim()) return;
      setSteps([]);
      setReport("");
      setError(null);
      setRunId(null);
      setRunning(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/research/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        await consume(res);
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "research failed");
      } finally {
        setRunning(false);
      }
    },
    [running, consume],
  );

  const reconnect = useCallback(
    async (id: string) => {
      setSteps([]);
      setReport("");
      setError(null);
      setRunId(id);
      setRunning(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/research/stream/${id}`, { signal: ctrl.signal });
        if (res.ok && res.body) await consume(res);
      } catch {
        /* ignore */
      } finally {
        setRunning(false);
      }
    },
    [consume],
  );

  const resume = useCallback(
    async (id: string) => {
      if (running) return;
      setSteps([]);
      setReport("");
      setError(null);
      setRunId(id);
      setRunning(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/research/resume`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        await consume(res);
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "resume failed");
      } finally {
        setRunning(false);
      }
    },
    [running, consume],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  // Note: intentionally NO abort-on-unmount here. A research run is server-backed and
  // reconnectable, so switching tabs lets it finish; reconnect_stream tails it from the DB.
  return { steps, report, running, runId, error, run, reconnect, resume, stop, setSteps, setReport };
}
