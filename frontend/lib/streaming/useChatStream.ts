"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/api";

import { parseSSE } from "./parseSSE";

export type Role = "user" | "assistant";
export type ChatMessage = { id: string; role: Role; content: string };

let _seq = 0;
const tmpId = () => `tmp-${_seq++}`;

/**
 * Streaming chat hook. The 60fps trick: incoming tokens are buffered and flushed
 * ONCE per requestAnimationFrame into the streaming assistant message, so a multi-
 * thousand-token answer never thrashes React or re-renders the rest of the list.
 */
export function useChatStream(model?: string, options?: Record<string, unknown>) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);

  const sessionIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Latest serve options (e.g. num_gpu/num_ctx for hybrid) via ref so `send` stays stable.
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const bufRef = useRef("");
  const rafRef = useRef<number | null>(null);
  const assistantIdRef = useRef<string | null>(null);

  const flush = useCallback(() => {
    rafRef.current = null;
    if (!bufRef.current) return;
    const chunk = bufRef.current;
    bufRef.current = "";
    const aid = assistantIdRef.current;
    setMessages((prev) =>
      prev.map((m) => (m.id === aid ? { ...m, content: m.content + chunk } : m)),
    );
  }, []);

  const schedule = useCallback(() => {
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(flush);
  }, [flush]);

  const cancelRaf = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    sessionIdRef.current = null;
    setSessionId(null);
    setMessages([]);
    setError(null);
  }, []);

  /** Load a persisted session's messages into the view (used by chat history). */
  const loadSession = useCallback((id: string, msgs: ChatMessage[]) => {
    abortRef.current?.abort();
    sessionIdRef.current = id;
    setSessionId(id);
    setMessages(msgs);
    setError(null);
  }, []);

  const send = useCallback(
    async (content: string) => {
      if (streaming || !content.trim()) return;
      setError(null);

      const userMsg: ChatMessage = { id: tmpId(), role: "user", content };
      const assistantId = tmpId();
      assistantIdRef.current = assistantId;
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: assistantId, role: "assistant", content: "" },
      ]);
      setStreaming(true);

      const ctrl = new AbortController();
      abortRef.current = ctrl;

      try {
        const res = await fetch(`${API_BASE}/api/m/chat/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content,
            session_id: sessionIdRef.current,
            model,
            options: optionsRef.current ?? {},
          }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

        for await (const frame of parseSSE(res)) {
          if (frame.type === "token") {
            bufRef.current += frame.content;
            schedule();
          } else if (frame.type === "error") {
            setError(frame.message);
          } else if (frame.type === "done") {
            if (frame.session_id) {
              sessionIdRef.current = frame.session_id;
              setSessionId(frame.session_id);
            }
            cancelRaf();
            flush();
            if (frame.message_id) {
              const mid = frame.message_id;
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, id: mid } : m)),
              );
            }
          }
        }
      } catch (e) {
        const err = e as { name?: string; message?: string };
        if (err?.name !== "AbortError") setError(err?.message ?? "Stream failed");
      } finally {
        cancelRaf();
        flush();
        // Drop the assistant bubble if nothing ever streamed (e.g. error / no model).
        setMessages((prev) =>
          prev.filter((m) => !(m.id === assistantId && m.role === "assistant" && m.content === "")),
        );
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [streaming, model, schedule, flush, cancelRaf],
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      cancelRaf();
    };
  }, [cancelRaf]);

  return { messages, streaming, error, sessionId, send, stop, newChat, loadSession };
}
