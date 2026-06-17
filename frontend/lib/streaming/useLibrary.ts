"use client";

import { useCallback, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type LibSource = { n: number; title: string; path: string };

/** Library hook: stream-index a local path, and ask cited questions over the indexed files. */
export function useLibrary() {
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<LibSource[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback(
    async (query: string) => {
      if (asking || !query.trim()) return;
      setAnswer("");
      setSources([]);
      setError(null);
      setAsking(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/library/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        for await (const frame of parseSSE(res)) {
          const e = frame as unknown as { type: string; content?: string; sources?: LibSource[]; message?: string };
          if (e.type === "sources") setSources(e.sources ?? []);
          else if (e.type === "token") setAnswer((p) => p + (e.content ?? ""));
          else if (e.type === "error") setError(e.message ?? "error");
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "ask failed");
      } finally {
        setAsking(false);
      }
    },
    [asking],
  );

  const addSource = useCallback(
    async (path: string, onDone?: () => void) => {
      if (adding || !path.trim()) return;
      setAdding(true);
      setProgress("Starting…");
      try {
        const res = await fetch(`${API_BASE}/api/m/library/add`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path }),
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        for await (const frame of parseSSE(res)) {
          const e = frame as unknown as {
            type: string;
            status?: string;
            completed?: number;
            total?: number;
            chunks?: number;
            chunk_count?: number;
            message?: string;
          };
          if (e.type === "progress") {
            const tail = e.chunks ? `, ${e.chunks} chunks` : "";
            setProgress(`${e.status ?? ""} (${e.completed ?? 0}/${e.total ?? 0}${tail})`);
          } else if (e.type === "done") {
            setProgress(`Indexed ${e.chunk_count ?? 0} chunks`);
          } else if (e.type === "error") {
            setProgress(`Error: ${e.message ?? "failed"}`);
          }
        }
      } catch (e) {
        setProgress(`Error: ${(e as Error).message}`);
      } finally {
        setAdding(false);
        onDone?.();
        window.setTimeout(() => setProgress(null), 5000);
      }
    },
    [adding],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { answer, sources, asking, error, progress, adding, ask, addSource, stop };
}
