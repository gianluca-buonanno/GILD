"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

/** Streams a 1–2 sentence TL;DR for a document (POST /api/m/documents/summarize). */
export function useDocSummary() {
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async (docId: string) => {
    abortRef.current?.abort();
    setLoading(true);
    setSummary("");
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch(`${API_BASE}/api/m/documents/summarize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: docId }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      for await (const frame of parseSSE(res)) {
        const f = frame as unknown as { type: string; content?: string };
        if (f.type === "token") setSummary((p) => p + (f.content ?? ""));
      }
    } catch {
      /* ignore — TL;DR is best-effort */
    } finally {
      if (abortRef.current === ctrl) setLoading(false);
    }
  }, []);

  const reset = useCallback(() => setSummary(""), []);
  useEffect(() => () => abortRef.current?.abort(), []);

  return { summary, loading, run, reset };
}
