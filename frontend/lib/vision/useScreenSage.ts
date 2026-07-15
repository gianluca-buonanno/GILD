"use client";

import { useCallback, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";
import { parseSSE } from "@/lib/streaming/parseSSE";

export type SageMode = "describe" | "ocr" | "explain" | "ask";

type AskArgs = { image: string; mode: SageMode; prompt: string; model: string | null };

/** Streams a local vision model's answer for a captured crop (POST /api/m/vision/ask). */
export function useScreenSage() {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback(
    async ({ image, mode, prompt, model }: AskArgs) => {
      abortRef.current?.abort();
      setAnswer("");
      setError(null);
      setBusy(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch(`${API_BASE}/api/m/vision/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image, mode, prompt, model }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        for await (const frame of parseSSE(res)) {
          const e = frame as unknown as { type: string; content?: string; message?: string };
          if (e.type === "token") setAnswer((p) => p + (e.content ?? ""));
          else if (e.type === "error") setError(e.message ?? "Vision request failed.");
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "Vision request failed.");
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);
  const reset = useCallback(() => {
    setAnswer("");
    setError(null);
  }, []);

  return { answer, busy, error, ask, stop, reset };
}
