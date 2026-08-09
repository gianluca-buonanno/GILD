"use client";

import { useEffect } from "react";

import { useChat } from "@/store/chat";

export type { AnswerSource, ChatMessage, QueuedMsg } from "@/store/chat";
export type Role = "user" | "assistant";

/**
 * Thin adapter over the module-level chat engine (store/chat.ts). The engine owns streaming,
 * the message QUEUE, interject, and regenerate — and survives tab switches, since it isn't
 * tied to this component's lifecycle. This hook just syncs the active model/options in and
 * subscribes the panel to state.
 */
export function useChatStream(model?: string, options?: Record<string, unknown>) {
  const messages = useChat((s) => s.messages);
  const streaming = useChat((s) => s.streaming);
  const error = useChat((s) => s.error);
  const sessionId = useChat((s) => s.sessionId);
  const sources = useChat((s) => s.sources);
  const queue = useChat((s) => s.queue);
  const queuePaused = useChat((s) => s.queuePaused);
  const personaId = useChat((s) => s.personaId);
  const remember = useChat((s) => s.remember);

  const send = useChat((s) => s.send);
  const interject = useChat((s) => s.interject);
  const enqueue = useChat((s) => s.enqueue);
  const removeQueued = useChat((s) => s.removeQueued);
  const editQueued = useChat((s) => s.editQueued);
  const moveQueued = useChat((s) => s.moveQueued);
  const clearQueue = useChat((s) => s.clearQueue);
  const pauseQueue = useChat((s) => s.pauseQueue);
  const resumeQueue = useChat((s) => s.resumeQueue);
  const stop = useChat((s) => s.stop);
  const newChat = useChat((s) => s.newChat);
  const loadSession = useChat((s) => s.loadSession);
  const adoptSession = useChat((s) => s.adoptSession);
  const regenerate = useChat((s) => s.regenerate);
  const setPersona = useChat((s) => s.setPersona);
  const setRemember = useChat((s) => s.setRemember);

  const optionsKey = JSON.stringify(options ?? {});
  useEffect(() => {
    useChat.getState().setModelOptions(model, options);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, optionsKey]);

  return {
    messages,
    streaming,
    error,
    sessionId,
    sources,
    queue,
    queuePaused,
    personaId,
    remember,
    send,
    interject,
    enqueue,
    removeQueued,
    editQueued,
    moveQueued,
    clearQueue,
    pauseQueue,
    resumeQueue,
    stop,
    newChat,
    loadSession,
    adoptSession,
    regenerate,
    setPersona,
    setRemember,
  };
}
