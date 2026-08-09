"use client";

import { create } from "zustand";

import { API_BASE } from "@/lib/api";
import { MicRecorder, supportsMic } from "@/lib/voice/audio";
import { transcribeWav } from "@/lib/voice/stt";

const SEGMENT_MS = 7000; // transcribe the mic in ~7s slices for a near-live transcript

export type VoiceCapture = {
  recording: boolean;
  transcript: string;
  title: string;
  level: number;
  elapsed: number;
  busy: boolean; // a segment is transcribing
  error: string | null;
  model: string | undefined; // Whisper model id, mirrored from the status query
  /** Set once a capture has been filed into a Workspace note, so we don't offer it twice. */
  savedDocId: string | null;

  setTitle: (t: string) => void;
  setTranscript: (t: string) => void;
  setModel: (m: string | undefined) => void;
  setSavedDocId: (id: string | null) => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => void;
  reset: () => void;
};

/**
 * The microphone capture engine lives at MODULE level, exactly like the chat engine in
 * `store/chat.ts` — so a recording survives tab switches instead of dying when the panel that
 * started it unmounts. Panels subscribe and render; none of them own the recorder.
 *
 * Deliberately NOT persisted: a microphone that switches itself back on after a reload is a bug,
 * not a feature. `reset()` on load is implicit — the store starts idle every session.
 */
let rec: MicRecorder | null = null;
let timers: number[] = [];
let flushing = false; // a transcription is in flight; the mic keeps buffering meanwhile
let startedAt = 0;

function clearTimers() {
  timers.forEach((t) => window.clearInterval(t));
  timers = [];
}

/** Drain one buffered slice → local Whisper → append. Skipped while one is in flight, so the next
 *  slice is simply larger; no audio is dropped. */
async function flushSegment(final = false) {
  if (!rec) return;
  if (flushing && !final) return;
  const wav = rec.takeWav();
  if (!wav) return;
  flushing = true;
  useVoice.setState({ busy: true });
  try {
    const text = await transcribeWav(wav, useVoice.getState().model);
    if (text) {
      useVoice.setState((s) => ({ transcript: s.transcript ? `${s.transcript} ${text}` : text }));
    }
  } catch (e) {
    if ((e as Error).message === "whisper_not_installed") {
      useVoice.setState({ error: "Local speech-to-text isn't available." });
    }
  } finally {
    flushing = false;
    useVoice.setState({ busy: false });
  }
}

export const useVoice = create<VoiceCapture>()((set, get) => ({
  recording: false,
  transcript: "",
  title: "",
  level: 0,
  elapsed: 0,
  busy: false,
  error: null,
  model: undefined,
  savedDocId: null,

  setTitle: (title) => set({ title }),
  setTranscript: (transcript) => set({ transcript }),
  setModel: (model) => set({ model }),
  setSavedDocId: (savedDocId) => set({ savedDocId }),

  start: async () => {
    if (get().recording) return;
    if (!supportsMic()) {
      set({
        error:
          "Microphone capture isn't available here. Open GILD at http://127.0.0.1:8000 or use the desktop app.",
      });
      return;
    }
    set({ error: null, transcript: "", elapsed: 0, savedDocId: null });
    // Warm the model so the first slice transcribes instantly (best-effort).
    void fetch(`${API_BASE}/api/m/voice/warm`, { method: "POST" }).catch(() => {});
    const r = new MicRecorder();
    try {
      await r.start();
    } catch (e) {
      const name = (e as { name?: string }).name;
      set({
        error:
          name === "NotAllowedError"
            ? "Microphone access was blocked. Allow the mic for GILD, then try again."
            : `Couldn't start the microphone: ${(e as Error).message}`,
      });
      return;
    }
    rec = r;
    startedAt = Date.now();
    set({ recording: true });
    timers.push(window.setInterval(() => void flushSegment(), SEGMENT_MS));
    timers.push(window.setInterval(() => set({ level: rec?.level ?? 0 }), 100));
    timers.push(window.setInterval(() => set({ elapsed: Math.floor((Date.now() - startedAt) / 1000) }), 500));
  },

  stop: async () => {
    if (!get().recording) return;
    clearTimers();
    set({ recording: false, level: 0 });
    await flushSegment(true); // transcribe the tail before tearing the mic down
    rec?.stop();
    rec = null;
  },

  toggle: () => {
    const s = get();
    void (s.recording ? s.stop() : s.start());
  },

  reset: () => {
    clearTimers();
    rec?.stop();
    rec = null;
    set({ recording: false, transcript: "", title: "", level: 0, elapsed: 0, busy: false, error: null, savedDocId: null });
  },
}));

/** mm:ss for the elapsed clock. */
export function fmtElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// A page unload kills the AudioContext anyway; release the mic track explicitly so the OS
// recording indicator clears immediately rather than on GC.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    clearTimers();
    rec?.stop();
  });
}
