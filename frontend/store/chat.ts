"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { API_BASE } from "@/lib/api";
import { parseSSE } from "@/lib/streaming/parseSSE";

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string };
export type QueuedMsg = { id: string; text: string };

let _seq = 0;
const tmpId = () => `tmp-${_seq++}`;

/**
 * The chat engine lives at MODULE level (not in a component), so an in-flight answer and the
 * message queue survive tab switches — the panel just re-subscribes. Tokens are rAF-batched
 * (with a timeout fallback for hidden tabs) exactly like the old hook.
 */
type ChatStore = {
  messages: ChatMessage[];
  streaming: boolean;
  error: string | null;
  sessionId: string | null;
  queue: QueuedMsg[];
  queuePaused: boolean;
  model: string | undefined;
  options: Record<string, unknown> | undefined;
  personaId: string | null; // selected persona (persisted preference)
  remember: boolean; // memory-aware chat toggle (persisted preference)

  setModelOptions: (model?: string, options?: Record<string, unknown>) => void;
  setPersona: (id: string | null) => void;
  setRemember: (v: boolean) => void;
  send: (text: string) => void;
  interject: (text: string) => void;
  removeQueued: (id: string) => void;
  resumeQueue: () => void;
  stop: () => void;
  newChat: () => void;
  loadSession: (id: string, msgs: ChatMessage[], personaId?: string | null) => void;
  regenerate: (modifier?: string) => void;
};

// ── engine internals (module scope, deliberately outside the store) ───────────
let abortCtrl: AbortController | null = null;
let buf = "";
let rafId: number | null = null;
let timeoutId: ReturnType<typeof setTimeout> | null = null;
let assistantId: string | null = null;
let pendingInterject: string | null = null;

function cancelFlushTimers() {
  if (rafId != null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (timeoutId != null) {
    clearTimeout(timeoutId);
    timeoutId = null;
  }
}

function flush() {
  cancelFlushTimers();
  if (!buf) return;
  const chunk = buf;
  buf = "";
  const aid = assistantId;
  useChat.setState((s) => ({
    messages: s.messages.map((m) => (m.id === aid ? { ...m, content: m.content + chunk } : m)),
  }));
}

function scheduleFlush() {
  if (rafId == null && typeof requestAnimationFrame !== "undefined") {
    rafId = requestAnimationFrame(flush);
  }
  if (timeoutId == null) {
    timeoutId = setTimeout(flush, 300); // rAF stalls in hidden tabs — keep the store fresh anyway
  }
}

async function dispatch(text: string | null, regenerate = false, regenerateModifier?: string) {
  const st = useChat.getState();
  if (st.streaming) return;

  useChat.setState({ error: null, streaming: true });
  const aid = tmpId();
  assistantId = aid;

  if (regenerate) {
    // drop the trailing assistant bubble locally; the server deletes it authoritatively
    useChat.setState((s) => {
      const msgs = [...s.messages];
      while (msgs.length && msgs[msgs.length - 1].role === "assistant") msgs.pop();
      return { messages: [...msgs, { id: aid, role: "assistant", content: "" }] };
    });
  } else {
    useChat.setState((s) => ({
      messages: [
        ...s.messages,
        { id: tmpId(), role: "user", content: text ?? "" },
        { id: aid, role: "assistant", content: "" },
      ],
    }));
  }

  const ctrl = new AbortController();
  abortCtrl = ctrl;
  const { model, options, sessionId, personaId, remember } = useChat.getState();

  try {
    const res = await fetch(`${API_BASE}/api/m/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: text ?? "",
        session_id: sessionId,
        model,
        options: options ?? {},
        regenerate,
        persona_id: personaId,
        remember,
        regenerate_modifier: regenerateModifier ?? null,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    for await (const frame of parseSSE(res)) {
      if (frame.type === "token") {
        buf += frame.content;
        scheduleFlush();
      } else if (frame.type === "error") {
        useChat.setState({ error: frame.message });
      } else if (frame.type === "done") {
        if (frame.session_id) useChat.setState({ sessionId: frame.session_id });
        flush();
        if (frame.message_id) {
          const mid = frame.message_id;
          useChat.setState((s) => ({
            messages: s.messages.map((m) => (m.id === aid ? { ...m, id: mid } : m)),
          }));
        }
      }
    }
  } catch (e) {
    const err = e as { name?: string; message?: string };
    if (err?.name !== "AbortError") useChat.setState({ error: err?.message ?? "Stream failed" });
  } finally {
    flush();
    // Drop the assistant bubble if nothing ever streamed (e.g. error / no model).
    useChat.setState((s) => ({
      messages: s.messages.filter((m) => !(m.id === assistantId && m.role === "assistant" && m.content === "")),
      streaming: false,
    }));
    if (abortCtrl === ctrl) abortCtrl = null;

    // An interjection jumps the queue; otherwise auto-advance it.
    if (pendingInterject != null) {
      const t = pendingInterject;
      pendingInterject = null;
      void dispatch(t);
    } else {
      maybeAdvance();
    }
  }
}

function maybeAdvance() {
  const s = useChat.getState();
  if (s.streaming || s.queuePaused || s.queue.length === 0) return;
  const [next, ...rest] = s.queue;
  useChat.setState({ queue: rest });
  void dispatch(next.text);
}

function hardReset(partial: Partial<ReturnType<typeof useChat.getState>>) {
  pendingInterject = null;
  abortCtrl?.abort();
  cancelFlushTimers();
  buf = "";
  useChat.setState({
    queue: [],
    queuePaused: false,
    error: null,
    streaming: false,
    ...partial,
  });
}

type ChatPrefs = Pick<ChatStore, "personaId" | "remember">;

export const useChat = create<ChatStore>()(
  persist<ChatStore, [], [], ChatPrefs>(
    (set, get) => ({
      messages: [],
      streaming: false,
      error: null,
      sessionId: null,
      queue: [],
      queuePaused: false,
      model: undefined,
      options: undefined,
      // "persona-default" (not null) so the picker's shown value always matches what we send —
      // selecting Default resolves to an empty system prompt and clears any prior snapshot.
      personaId: "persona-default",
      remember: false,

      setModelOptions: (model, options) => set({ model, options }),
      setPersona: (personaId) => set({ personaId }),
      setRemember: (remember) => set({ remember }),

  send: (text) => {
    const t = text.trim();
    if (!t) return;
    if (get().streaming) {
      set((s) => ({ queue: [...s.queue, { id: tmpId(), text: t }] }));
      return;
    }
    set({ queuePaused: false }); // a fresh send always resumes the flow
    void dispatch(t);
  },

  interject: (text) => {
    const t = text.trim();
    if (!t) return;
    if (get().streaming) {
      pendingInterject = t; // the aborted dispatch's finally sends it (jumping the queue)
      set({ queuePaused: false });
      abortCtrl?.abort();
    } else {
      set({ queuePaused: false });
      void dispatch(t);
    }
  },

  removeQueued: (id) => set((s) => ({ queue: s.queue.filter((q) => q.id !== id) })),

  resumeQueue: () => {
    set({ queuePaused: false });
    maybeAdvance();
  },

  stop: () => {
    set({ queuePaused: true }); // stopping should never fire the next thing
    abortCtrl?.abort();
  },

  newChat: () => hardReset({ sessionId: null, messages: [] }),

  loadSession: (id, msgs, personaId) => {
    hardReset({ sessionId: id, messages: msgs });
    // Reflect the loaded session's frozen persona in the picker (falls back to Default).
    if (personaId !== undefined) set({ personaId: personaId || "persona-default" });
  },

  regenerate: (modifier) => {
    const s = get();
    if (s.streaming || !s.sessionId || s.messages.length === 0) return;
    // Works both as "regenerate" (last = assistant) and "retry" (last = user — e.g. the
    // provider errored before any token; the backend re-streams from the user turn).
    void dispatch(null, true, modifier);
  },
    }),
    {
      name: "gild-chat",
      // Only the two preferences persist — never messages/queue/stream state.
      partialize: (s) => ({ personaId: s.personaId, remember: s.remember }),
    },
  ),
);
