"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { API_BASE } from "@/lib/api";
import { invalidateQuery } from "@/lib/queryCache";
import { MicRecorder, supportsMic } from "@/lib/voice/audio";
import { transcribeWav } from "@/lib/voice/stt";
import { usePrefs } from "@/store/prefs";

const SEGMENT_MS = 7000; // transcribe the mic in ~7s slices for a near-live transcript
const MAX_SLICE_S = 120; // never put more than 2 minutes of audio in a single request
const SILENCE_PROBE_MS = 2500; // long enough to know the device is handing us digital zero
const SILENCE_WARN_MS = 9000; // still nothing after the fallback → tell the user

export type VoiceCapture = {
  recording: boolean;
  /** Stopped, but the queued audio is still being transcribed. The capture is NOT finished. */
  finishing: boolean;
  /** The mic has delivered nothing but digital silence — a muted or wrong input device. */
  silent: boolean;
  transcript: string;
  title: string;
  level: number;
  elapsed: number;
  busy: boolean; // a segment is transcribing
  pending: number; // segments waiting in the queue
  error: string | null;
  model: string | undefined; // Whisper model id, mirrored from the status query
  saving: boolean;
  /** Set once a capture has been filed into a Workspace note, so we don't offer it twice. */
  savedDocId: string | null;

  setTitle: (t: string) => void;
  setTranscript: (t: string) => void;
  setModel: (m: string | undefined) => void;
  setSavedDocId: (id: string | null) => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => void;
  /** Create-or-update this capture's Workspace note. Defaults to filing the raw transcript. */
  saveNote: (content?: string) => Promise<string | null>;
  /** Throw the capture away, deleting its note if one was filed. */
  discard: () => Promise<void>;
  reset: () => void;
};

/**
 * The microphone capture engine lives at MODULE level, exactly like the chat engine in
 * `store/chat.ts` — so a recording survives tab switches instead of dying when the panel that
 * started it unmounts. Panels subscribe and render; none of them own the recorder.
 *
 * Transcription runs through a SERIAL QUEUE rather than a fire-and-forget timer. Whisper on a CPU
 * is regularly slower than real time, and the old design skipped a flush whenever one was already
 * in flight — so the backlog grew unboundedly, and `stop()` could return while text was still
 * arriving, letting you save a note that was missing its own ending. A queue keeps segments in
 * order, bounds each request, and gives `stop()` something definite to wait for.
 *
 * The recorder state is not persisted (a microphone that switches itself back on after a reload is
 * a bug), but the TRANSCRIPT is — losing a meeting to an accidental refresh is unacceptable.
 */
let rec: MicRecorder | null = null;
let intervals: number[] = [];
let timeouts: number[] = [];
let queue: Blob[] = [];
let worker: Promise<void> | null = null;
let startedAt = 0;
let triedNativeRate = false; // the silence fallback only gets one shot per recording

function clearTimers() {
  intervals.forEach((t) => window.clearInterval(t));
  timeouts.forEach((t) => window.clearTimeout(t));
  intervals = [];
  timeouts = [];
}

/** Move everything the mic has buffered into the transcription queue, in bounded slices. */
function enqueueBuffered() {
  if (!rec) return;
  for (;;) {
    const wav = rec.takeWav(MAX_SLICE_S);
    if (!wav) break;
    queue.push(wav);
  }
  useVoice.setState({ pending: queue.length });
  startWorker();
}

/** One worker drains the queue in order. Errors are surfaced, never swallowed. */
function startWorker() {
  if (worker || !queue.length) return;
  worker = (async () => {
    try {
      while (queue.length) {
        const wav = queue.shift()!;
        useVoice.setState({ busy: true, pending: queue.length });
        const { text, error } = await transcribeWav(wav, useVoice.getState().model);
        if (error) useVoice.setState({ error });
        if (text) {
          useVoice.setState((s) => ({
            transcript: s.transcript ? `${s.transcript} ${text}` : text,
            // New words arrived, so whatever we said about silence no longer holds.
            silent: false,
          }));
        }
      }
    } finally {
      worker = null;
      useVoice.setState({ busy: false, pending: queue.length });
    }
  })();
}

/** Wait for every queued segment to finish transcribing. */
async function drain(): Promise<void> {
  while (worker || queue.length) {
    startWorker();
    await worker;
  }
}

/** Bring the mic up, optionally at the device's native rate. Shared by start() and the fallback. */
async function openMic(nativeRate: boolean): Promise<string | null> {
  const r = new MicRecorder({ deviceId: usePrefs.getState().micDeviceId || undefined, nativeRate });
  try {
    await r.start();
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name === "NotAllowedError") return "Microphone access was blocked. Allow the mic for GILD, then try again.";
    if (name === "NotFoundError" || name === "OverconstrainedError")
      return "That microphone isn't available. Pick a different input and try again.";
    return `Couldn't start the microphone: ${(e as Error).message}`;
  }
  rec = r;
  return null;
}

/** The timers that drive segmenting, the VU meter, the clock, and silence detection. */
function armTimers() {
  intervals.push(window.setInterval(() => enqueueBuffered(), SEGMENT_MS));
  intervals.push(window.setInterval(() => useVoice.setState({ level: rec?.level ?? 0 }), 100));
  intervals.push(
    window.setInterval(() => useVoice.setState({ elapsed: Math.floor((Date.now() - startedAt) / 1000) }), 500),
  );

  // A muted or wrong input device delivers PURE digital zero — not room noise. Detecting that is
  // the difference between "you were quiet" and "GILD is deaf", and it used to be invisible: the
  // app happily recorded silence for as long as you let it and then showed nothing at all.
  timeouts.push(
    window.setTimeout(() => {
      if (!rec || !useVoice.getState().recording) return;
      if (rec.peak > 0 || triedNativeRate) return;
      // A forced 16 kHz AudioContext can come back silent on some capture devices. Retry once at
      // the device's own rate before blaming the microphone — the backend resamples either way.
      triedNativeRate = true;
      void (async () => {
        clearTimers();
        rec?.stop();
        rec = null;
        const err = await openMic(true);
        if (err || !rec) {
          useVoice.setState({ recording: false, error: err ?? "The microphone stopped unexpectedly." });
          return;
        }
        armTimers();
      })();
    }, SILENCE_PROBE_MS),
  );

  timeouts.push(
    window.setTimeout(() => {
      if (!rec || !useVoice.getState().recording) return;
      if (rec.peak === 0) useVoice.setState({ silent: true });
    }, SILENCE_WARN_MS),
  );
}

export const useVoice = create<VoiceCapture>()(
  persist(
    (set, get) => ({
      recording: false,
      finishing: false,
      silent: false,
      transcript: "",
      title: "",
      level: 0,
      elapsed: 0,
      busy: false,
      pending: 0,
      error: null,
      model: undefined,
      saving: false,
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
        set({ error: null, transcript: "", elapsed: 0, savedDocId: null, silent: false, pending: 0 });
        // Warm the model so the first slice transcribes instantly (best-effort).
        void fetch(`${API_BASE}/api/m/voice/warm`, { method: "POST" }).catch(() => {});
        triedNativeRate = false;
        const err = await openMic(false);
        if (err) {
          set({ error: err });
          return;
        }
        startedAt = Date.now();
        set({ recording: true });
        armTimers();
      },

      stop: async () => {
        if (!get().recording) return;
        clearTimers();
        const peak = rec?.peak ?? 0;
        set({ recording: false, level: 0, finishing: true });
        enqueueBuffered(); // the tail, before the mic goes away
        rec?.stop(); // release the device now — the OS indicator shouldn't linger while we transcribe
        rec = null;
        await drain(); // every segment is in, so what we save is the whole recording
        set({ finishing: false });

        const s = get();
        if (s.transcript.trim()) {
          await s.saveNote(); // stopping is what "save this" means — no extra click required
        } else if (!s.error) {
          set({
            error:
              peak === 0
                ? "Nothing was recorded — the microphone sent silence for the whole session. Pick a different input below and try again."
                : "Nothing recognisable was transcribed. The audio was very quiet, or contained no speech.",
          });
        }
      },

      toggle: () => {
        const s = get();
        void (s.recording ? s.stop() : s.start());
      },

      saveNote: async (content) => {
        const s = get();
        const body = (content ?? `${s.transcript.trim()}\n`).trim();
        if (!body) return null;
        const title = s.title.trim() || `Capture — ${new Date().toLocaleString()}`;
        set({ saving: true });
        try {
          const path = s.savedDocId ? "/api/m/documents/update" : "/api/m/documents/create";
          const payload = s.savedDocId
            ? { id: s.savedDocId, title, content: body }
            : { title, kind: "markdown", content: body };
          const res = await fetch(`${API_BASE}${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const doc = (await res.json()) as { id?: string };
          const id = doc.id ?? s.savedDocId;
          set({ savedDocId: id ?? null, error: null });
          invalidateQuery(["documents"]);
          invalidateQuery(["doc-graph"]);
          return id ?? null;
        } catch {
          set({
            error: "The transcript couldn't be saved as a note. It's still here — try Save again once the backend is up.",
          });
          return null;
        } finally {
          set({ saving: false });
        }
      },

      discard: async () => {
        const id = get().savedDocId;
        if (id) {
          await fetch(`${API_BASE}/api/m/documents/delete`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
          }).catch(() => {});
          invalidateQuery(["documents"]);
          invalidateQuery(["doc-graph"]);
        }
        get().reset();
      },

      reset: () => {
        clearTimers();
        rec?.stop();
        rec = null;
        queue = [];
        set({
          recording: false,
          finishing: false,
          silent: false,
          transcript: "",
          title: "",
          level: 0,
          elapsed: 0,
          busy: false,
          pending: 0,
          error: null,
          saving: false,
          savedDocId: null,
        });
      },
    }),
    {
      name: "gild-capture",
      // Only the capture's CONTENT survives a reload. Live recorder state must not: a microphone
      // that turns itself back on after a refresh is a bug, not a feature.
      partialize: (s) => ({ transcript: s.transcript, title: s.title, savedDocId: s.savedDocId }),
    },
  ),
);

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
