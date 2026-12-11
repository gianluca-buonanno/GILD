"use client";

import { useEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { Mic, Stop } from "@/components/icons";
import { MicRecorder, supportsMic } from "@/lib/voice/audio";
import { transcribeWav } from "@/lib/voice/stt";
import { usePrefs } from "@/store/prefs";

/** Reusable push-to-talk dictation button. Click to record, click again to transcribe locally and
 *  hand the text back via `onText`. Self-gates on mount so it's safe on server-rendered pages
 *  (the mic-capability check differs between server and client). Used across every input on the
 *  platform so voice dictation works the same everywhere. */
export function MicButton({
  onText,
  size = 10,
  className = "",
}: {
  onText: (text: string) => void;
  size?: 9 | 10;
  className?: string;
}) {
  const recRef = useRef<MicRecorder | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Why the last dictation produced nothing. Silence and failure are not the same thing, and
  // showing neither is how a broken mic looks exactly like a working one.
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setMounted(true);
    return () => recRef.current?.stop();
  }, []);

  const toggle = async () => {
    if (on) {
      setOn(false);
      const rec = recRef.current;
      recRef.current = null;
      if (!rec) return;
      const wav = rec.takeWav();
      const silent = rec.peak === 0;
      rec.stop();
      if (!wav) return;
      setBusy(true);
      const { text, error } = await transcribeWav(wav);
      setBusy(false);
      if (text) {
        setProblem(null);
        onText(text);
      } else {
        setProblem(
          error ??
            (silent
              ? "That microphone recorded silence — check the input device in Settings."
              : "Nothing recognisable was picked up."),
        );
      }
    } else {
      setProblem(null);
      const rec = new MicRecorder({ deviceId: usePrefs.getState().micDeviceId || undefined });
      try {
        await rec.start();
      } catch (e) {
        setProblem(
          (e as { name?: string }).name === "NotAllowedError"
            ? "Microphone access is blocked for GILD."
            : "Couldn't start the microphone.",
        );
        return;
      }
      recRef.current = rec;
      setOn(true);
    }
  };

  if (!mounted || !supportsMic()) return null;
  const dim = size === 9 ? "h-9 w-9" : "h-10 w-10";
  return (
    <GlassButton
      onClick={toggle}
      disabled={busy}
      aria-label={on ? "Stop recording and transcribe" : "Dictate with your voice"}
      title={
        problem
          ? problem
          : on
            ? "Stop & transcribe (local)"
            : busy
              ? "Transcribing…"
              : "Dictate — speak and it types (100% local)"
      }
      className={`${dim} shrink-0 justify-center p-0 ${className}`}
      style={
        on
          ? { background: "var(--danger)", color: "#fff", borderColor: "var(--danger)" }
          : problem
            ? { borderColor: "var(--warn)", color: "var(--warn)" }
            : undefined
      }
    >
      {busy ? <span className="text-[11px]">…</span> : on ? <Stop size={16} /> : <Mic size={size === 9 ? 16 : 17} />}
    </GlassButton>
  );
}
