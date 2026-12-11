"use client";

import { AnimatePresence, motion } from "motion/react";

import { Mic, Stop } from "@/components/icons";
import { SNAPPY } from "@/lib/motion";
import { fmtElapsed, useVoice } from "@/store/voice";

/**
 * Always-visible proof that the microphone is live.
 *
 * Capture now survives navigation (store/voice.ts), which means the panel that started it is
 * usually off-screen — so the only honest design is a global indicator that shows the elapsed
 * time and can stop the recording from anywhere. A hot mic must never be invisible.
 *
 * It also stays up through the tail of the work. Stopping from here has to transcribe whatever is
 * still queued and file the note, and vanishing the instant the mic closed made a capture that was
 * still finishing look like one that had silently failed.
 */
export function RecordingIndicator() {
  const recording = useVoice((s) => s.recording);
  const finishing = useVoice((s) => s.finishing);
  const saving = useVoice((s) => s.saving);
  const elapsed = useVoice((s) => s.elapsed);
  const level = useVoice((s) => s.level);
  const busy = useVoice((s) => s.busy);
  const pending = useVoice((s) => s.pending);
  const stop = useVoice((s) => s.stop);

  const wrapping = !recording && (finishing || saving);
  const tone = recording ? "var(--danger)" : "var(--accent)";

  return (
    <AnimatePresence>
      {(recording || wrapping) && (
        <motion.div
          initial={{ opacity: 0, y: 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.96 }}
          transition={SNAPPY}
          className="flex items-center gap-2 rounded-full border px-2.5 py-1.5"
          style={{ borderColor: tone, background: `color-mix(in srgb, ${tone} 12%, transparent)` }}
          role="status"
          aria-live="polite"
        >
          <span className="relative grid h-4 w-4 shrink-0 place-items-center">
            <span
              className="absolute inset-0 rounded-full"
              style={{
                background: tone,
                opacity: 0.3,
                transform: `scale(${1 + (recording ? level : 0) * 1.2})`,
                transition: "transform 0.1s linear",
              }}
            />
            <Mic size={11} className="relative" />
          </span>
          {recording ? (
            <>
              <span className="text-[11px] font-medium tabular-nums" style={{ color: tone }}>
                {fmtElapsed(elapsed)}
              </span>
              <span className="text-[10px] text-ink-soft">{busy ? "transcribing" : "recording"}</span>
              <button
                onClick={() => void stop()}
                title="Stop recording and save the transcript to Workspace"
                aria-label="Stop recording"
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full transition-colors hover:bg-[var(--danger)] hover:text-white"
                style={{ color: tone }}
              >
                <Stop size={10} />
              </button>
            </>
          ) : (
            <span className="text-[10px] text-ink-soft">
              {saving ? "saving note…" : pending > 1 ? `finishing — ${pending} left` : "finishing transcript…"}
            </span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
