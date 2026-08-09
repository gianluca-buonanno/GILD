"use client";

import { useCallback, useRef, useState } from "react";

import { API_BASE, getJSON } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type RStep = { kind: string; title: string; detail: string };
export type RStatus = "running" | "done" | "error" | "interrupted";

/** One question in a research thread: what was asked, the steps taken, and the cited report. */
export type RTurn = {
  id: string; // stable client key — patches address turns by id, never by index
  runId: string | null;
  query: string;
  steps: RStep[];
  report: string;
  status: RStatus;
};

type SessionResp = {
  session_id: string;
  turns: { run_id: string; query: string; status: string; report: string; steps: RStep[] }[];
};

let _seq = 0;
const turnId = () => `turn-${++_seq}`;

/**
 * Deep Research is threaded: a session is an ordered list of turns, and asking a follow-up
 * APPENDS a turn (passing session_id) instead of wiping the panel. The backend feeds earlier
 * questions, findings and sources into the new turn's planning + synthesis.
 */
export function useResearch() {
  const [turns, setTurns] = useState<RTurn[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Mirrors of state for use inside async callbacks, where the closed-over value goes stale.
  const sessionRef = useRef<string | null>(null);
  const runningRef = useRef(false);

  const setSession = useCallback((id: string | null) => {
    sessionRef.current = id;
    setSessionId(id);
  }, []);
  const setBusy = useCallback((v: boolean) => {
    runningRef.current = v;
    setRunning(v);
  }, []);

  const patch = useCallback((id: string, fn: (t: RTurn) => RTurn) => {
    setTurns((p) => p.map((t) => (t.id === id ? fn(t) : t)));
  }, []);

  const consume = useCallback(
    async (res: Response, id: string) => {
      for await (const frame of parseSSE(res)) {
        const e = frame as unknown as {
          type: string;
          run_id?: string;
          session_id?: string;
          kind?: string;
          title?: string;
          detail?: string;
          content?: string;
          message?: string;
          status?: string;
        };
        if (e.type === "run") {
          if (e.session_id) setSession(e.session_id);
          patch(id, (t) => ({ ...t, runId: e.run_id ?? null }));
        } else if (e.type === "step") {
          patch(id, (t) => ({
            ...t,
            steps: [...t.steps, { kind: e.kind ?? "", title: e.title ?? "", detail: e.detail ?? "" }],
          }));
        } else if (e.type === "token") {
          patch(id, (t) => ({ ...t, report: t.report + (e.content ?? "") }));
        } else if (e.type === "report") {
          patch(id, (t) => ({ ...t, report: e.content ?? "" }));
        } else if (e.type === "done") {
          patch(id, (t) => ({ ...t, status: (e.status as RStatus) ?? "done" }));
        } else if (e.type === "error") {
          setError(e.message ?? "error");
          patch(id, (t) => ({ ...t, status: "error" }));
        }
      }
    },
    [patch, setSession],
  );

  /** Stream into an existing turn, handling abort/failure without losing what already arrived. */
  const stream = useCallback(
    async (id: string, req: () => Promise<Response>) => {
      setBusy(true);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await req();
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        await consume(res, id);
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name === "AbortError") {
          patch(id, (t) => (t.status === "running" ? { ...t, status: "interrupted" } : t));
        } else {
          setError(err?.message ?? "research failed");
          patch(id, (t) => (t.status === "running" ? { ...t, status: "error" } : t));
        }
      } finally {
        setBusy(false);
      }
    },
    [consume, patch, setBusy],
  );

  /** Ask a question — appends a turn to the current thread (or opens one if there is none). */
  const run = useCallback(
    async (query: string) => {
      if (runningRef.current || !query.trim()) return;
      setError(null);
      const id = turnId();
      setTurns((p) => [...p, { id, runId: null, query, steps: [], report: "", status: "running" }]);
      const sid = sessionRef.current;
      await stream(id, () =>
        fetch(`${API_BASE}/api/m/research/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, session_id: sid }),
          signal: abortRef.current?.signal,
        }),
      );
    },
    [stream],
  );

  /** Clear the panel and start a fresh thread. */
  const newSession = useCallback(() => {
    abortRef.current?.abort();
    setTurns([]);
    setError(null);
    setSession(null);
  }, [setSession]);

  /** Load a whole saved thread (every turn) from history. Returns the turns it built, so a
   *  caller can immediately address one by id without waiting for a re-render. */
  const openSession = useCallback(
    async (id: string): Promise<RTurn[]> => {
      abortRef.current?.abort();
      setError(null);
      const d = await getJSON<SessionResp>(`/api/m/research/session/${id}`);
      const built: RTurn[] = (d.turns ?? []).map((t) => ({
        id: turnId(),
        runId: t.run_id,
        query: t.query,
        steps: t.steps ?? [],
        report: t.report ?? "",
        status: (t.status as RStatus) ?? "done",
      }));
      setSession(d.session_id || id);
      setTurns(built);
      return built;
    },
    [setSession],
  );

  /** Tail a run that is still in progress on the server (e.g. after a tab switch). */
  const reconnect = useCallback(
    async (sessionKey: string, runIdToTail: string) => {
      const built = await openSession(sessionKey);
      const target = built.find((t) => t.runId === runIdToTail);
      if (!target) return;
      patch(target.id, (t) => ({ ...t, steps: [], report: "", status: "running" }));
      await stream(target.id, () =>
        fetch(`${API_BASE}/api/m/research/stream/${runIdToTail}`, { signal: abortRef.current?.signal }),
      );
    },
    [openSession, patch, stream],
  );

  /** Re-run an interrupted/errored turn in place, from its checkpointed sources where possible. */
  const resume = useCallback(
    async (turn: RTurn) => {
      if (runningRef.current || !turn.runId) return;
      setError(null);
      patch(turn.id, (t) => ({ ...t, steps: [], report: "", status: "running" }));
      await stream(turn.id, () =>
        fetch(`${API_BASE}/api/m/research/resume`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: turn.runId }),
          signal: abortRef.current?.signal,
        }),
      );
    },
    [patch, stream],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  // Note: intentionally NO abort-on-unmount here. A research run is server-backed and
  // reconnectable, so switching tabs lets it finish; reconnect_stream tails it from the DB.
  return {
    turns,
    sessionId,
    running,
    error,
    run,
    newSession,
    openSession,
    reconnect,
    resume,
    stop,
  };
}
