"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

/** Streams an AI document revision; the caller diffs `suggestion` vs the current content. */
export function useDocSuggest() {
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async (docId: string, instruction: string, model?: string) => {
    setSuggesting(true);
    setSuggestion("");
    setError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch(`${API_BASE}/api/m/documents/suggest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: docId, instruction, model }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      for await (const frame of parseSSE(res)) {
        const f = frame as unknown as { type: string; content?: string; message?: string };
        if (f.type === "token") setSuggestion((prev) => (prev ?? "") + (f.content ?? ""));
        else if (f.type === "error") setError(f.message ?? "error");
      }
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name !== "AbortError") setError(err?.message ?? "suggest failed");
    } finally {
      setSuggesting(false);
    }
  }, []);

  const reset = useCallback(() => {
    setSuggestion(null);
    setError(null);
  }, []);

  // Abort the in-flight suggestion if the editor unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  return { suggesting, suggestion, error, run, reset };
}
