"use client";

import { useEffect, useRef, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { Mic, Stop } from "@/components/icons";
import { MicRecorder, supportsMic } from "@/lib/voice/audio";
import { transcribeWav } from "@/lib/voice/stt";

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
      rec.stop();
      if (!wav) return;
      setBusy(true);
      try {
        const text = await transcribeWav(wav);
        if (text) onText(text);
      } catch {
        /* dictation is best-effort */
      } finally {
        setBusy(false);
      }
    } else {
      const rec = new MicRecorder();
      try {
        await rec.start();
      } catch {
        return; // mic blocked / unavailable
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
      title={on ? "Stop & transcribe (local)" : busy ? "Transcribing…" : "Dictate — speak and it types (100% local)"}
      className={`${dim} shrink-0 justify-center p-0 ${className}`}
      style={on ? { background: "var(--danger)", color: "#fff", borderColor: "var(--danger)" } : undefined}
    >
      {busy ? <span className="text-[11px]">…</span> : on ? <Stop size={16} /> : <Mic size={size === 9 ? 16 : 17} />}
    </GlassButton>
  );
}
