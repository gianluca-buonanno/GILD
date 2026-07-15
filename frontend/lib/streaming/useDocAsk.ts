"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type AskSource = {
  n: number;
  title: string;
  origin: string; // authored | imported
  ref_id: string;
  path: string;
  excerpt?: string;
};

/** Streams a cited answer grounded in the document workspace (POST /api/m/documents/ask). */
export function useDocAsk() {
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<AskSource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback(async (query: string) => {
    abortRef.current?.abort();
    setAsking(true);
    setAnswer("");
    setSources([]);
    setError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch(`${API_BASE}/api/m/documents/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      for await (const frame of parseSSE(res)) {
        const f = frame as unknown as { type: string; content?: string; message?: string; sources?: AskSource[] };
        if (f.type === "sources") setSources(f.sources ?? []);
        else if (f.type === "token") setAnswer((p) => p + (f.content ?? ""));
        else if (f.type === "error") setError(f.message ?? "Ask failed.");
      }
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name !== "AbortError") setError(err?.message ?? "Ask failed.");
    } finally {
      if (abortRef.current === ctrl) setAsking(false); // don't clear a superseded request's state
    }
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);
  const reset = useCallback(() => {
    setAnswer("");
    setSources([]);
    setError(null);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { asking, answer, sources, error, ask, stop, reset };
}
