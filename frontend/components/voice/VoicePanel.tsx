"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Documents as DocsIcon, Mic, Stop } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { parseSSE } from "@/lib/streaming/parseSSE";
import { MicRecorder, supportsMic } from "@/lib/voice/audio";
import { transcribeWav, type VoiceStatus } from "@/lib/voice/stt";

const SEGMENT_MS = 7000; // transcribe the mic in ~7s slices for a near-live transcript

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function VoicePanel() {
  const qc = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ["voice-status"],
    queryFn: () => getJSON<VoiceStatus>("/api/m/voice/status"),
    refetchInterval: (q) => ((q.state.data as VoiceStatus | undefined)?.loaded ? false : 4000),
  });

  const [title, setTitle] = useState("");
  const [recording, setRecording] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [notes, setNotes] = useState("");
  const [notesLoading, setNotesLoading] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); // a segment is transcribing

  const recRef = useRef<MicRecorder | null>(null);
  const timersRef = useRef<number[]>([]);
  const busyRef = useRef(false);
  const notesAbort = useRef<AbortController | null>(null);

  const clearTimers = () => {
    timersRef.current.forEach((t) => window.clearInterval(t));
    timersRef.current = [];
  };

  // Drain one buffered slice → local Whisper → append to the transcript. Skips while one is in
  // flight (the mic keeps buffering, so no audio is lost — the next slice is just larger).
  const flushSegment = async (final = false) => {
    const rec = recRef.current;
    if (!rec) return;
    if (busyRef.current && !final) return;
    const wav = rec.takeWav();
    if (!wav) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const text = await transcribeWav(wav, status?.model);
      if (text) setTranscript((p) => (p ? `${p} ${text}` : text));
    } catch (e) {
      if ((e as Error).message === "whisper_not_installed") setErr("Local speech-to-text isn't available.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const start = async () => {
    if (!supportsMic()) {
      setErr("Microphone capture isn't available here. Open GILD at http://127.0.0.1:8000 or use the desktop app.");
      return;
    }
    setErr(null);
    setTranscript("");
    setNotes("");
    setSavedId(null);
    setElapsed(0);
    // Warm the model so the first slice transcribes instantly (best-effort).
    void fetch(`${API_BASE}/api/m/voice/warm`, { method: "POST" }).catch(() => {});
    const rec = new MicRecorder();
    try {
      await rec.start();
    } catch (e) {
      const name = (e as { name?: string }).name;
      setErr(
        name === "NotAllowedError"
          ? "Microphone access was blocked. Allow the mic for GILD, then try again."
          : `Couldn't start the microphone: ${(e as Error).message}`,
      );
      return;
    }
    recRef.current = rec;
    setRecording(true);
    const startedAt = Date.now();
    timersRef.current.push(window.setInterval(() => void flushSegment(), SEGMENT_MS));
    timersRef.current.push(window.setInterval(() => setLevel(recRef.current?.level ?? 0), 100));
    timersRef.current.push(window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 500));
  };

  const stop = async () => {
    clearTimers();
    setRecording(false);
    setLevel(0);
    await flushSegment(true); // transcribe the tail
    recRef.current?.stop();
    recRef.current = null;
  };

  const generateNotes = async () => {
    if (!transcript.trim()) return;
    notesAbort.current?.abort();
    const ctrl = new AbortController();
    notesAbort.current = ctrl;
    setNotes("");
    setNotesLoading(true);
    setSavedId(null);
    try {
      const res = await fetch(`${API_BASE}/api/m/voice/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript, title }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      for await (const frame of parseSSE(res)) {
        const f = frame as unknown as { type: string; content?: string; message?: string };
        if (f.type === "token") setNotes((p) => p + (f.content ?? ""));
        else if (f.type === "error") setErr(f.message ?? "Note generation failed.");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setErr("Couldn't generate notes.");
    } finally {
      if (notesAbort.current === ctrl) setNotesLoading(false);
    }
  };

  const saveToWorkspace = async () => {
    const heading = title.trim() || `Meeting notes — ${new Date().toLocaleString()}`;
    const content = `${notes.trim()}\n\n---\n\n## Full transcript\n\n${transcript.trim()}\n`;
    const doc = await postJSON<{ id: string }>("/api/m/documents/create", {
      title: heading,
      kind: "markdown",
      content,
    });
    qc.invalidateQueries({ queryKey: ["documents"] });
    qc.invalidateQueries({ queryKey: ["doc-graph"] });
    setSavedId(doc.id);
  };

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      clearTimers();
      recRef.current?.stop();
      notesAbort.current?.abort();
    };
  }, []);

  const chooseModel = async (model: string) => {
    await postJSON("/api/m/voice/model", { model });
    qc.invalidateQueries({ queryKey: ["voice-status"] });
  };

  const canNotes = transcript.trim().length > 0 && !recording;

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={Mic} title="Voice" subtitle="Local speech-to-text · your audio never leaves this machine">
        {status?.installed && (
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: status.loaded ? "var(--accent)" : "var(--text-secondary)" }}
              title={status.loaded ? `Model loaded: ${status.loaded}` : "Model loads on first use"}
            />
            <select
              aria-label="Speech model"
              value={status.model}
              onChange={(e) => chooseModel(e.target.value)}
              className="rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[12px] text-ink outline-none"
              style={{ background: "var(--glass-fill-strong)" }}
              title="Whisper model — bigger is more accurate but slower"
            >
              {status.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </PanelHeader>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 p-6">
          {status && !status.installed && (
            <div className="tile p-4 text-[13px] text-ink-soft">
              Local speech‑to‑text isn&apos;t installed. Add <span className="text-ink">faster‑whisper</span> to the
              backend (it ships with the desktop app), then reload.
            </div>
          )}

          {/* ── recorder ─────────────────────────────────────────── */}
          <div className="tile flex flex-col items-center gap-4 p-6 text-center">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Meeting or lecture title (optional)"
              className="w-full max-w-md bg-transparent text-center text-[15px] font-medium text-ink outline-none placeholder:text-ink-soft/50"
            />

            {!recording ? (
              <>
                <button
                  onClick={start}
                  disabled={status && !status.installed}
                  className="grid h-20 w-20 place-items-center rounded-full text-white shadow-[var(--shadow-soft)] transition-transform hover:scale-105 disabled:opacity-40"
                  style={{ background: "var(--bubble-user)" }}
                  aria-label="Start recording"
                >
                  <Mic size={32} />
                </button>
                <p className="max-w-sm text-[13px] text-ink-soft">
                  Capture a meeting or lecture. GILD transcribes it live on your GPU/CPU and drafts notes with
                  action items — then you can save it to your Workspace.
                </p>
              </>
            ) : (
              <>
                <button
                  onClick={stop}
                  className="relative grid h-20 w-20 place-items-center rounded-full text-white"
                  style={{ background: "var(--danger)" }}
                  aria-label="Stop recording"
                >
                  <span
                    className="absolute inset-0 rounded-full"
                    style={{ background: "var(--danger)", opacity: 0.35, transform: `scale(${1 + level * 0.6})`, transition: "transform 0.1s" }}
                  />
                  <Stop size={28} />
                </button>
                {/* VU meter */}
                <div className="flex h-6 items-end gap-[3px]" aria-hidden="true">
                  {Array.from({ length: 28 }).map((_, i) => {
                    const active = level * 28 > i;
                    return (
                      <span
                        key={i}
                        className="w-[3px] rounded-full"
                        style={{
                          height: `${20 + (i % 5) * 6}%`,
                          background: active ? "var(--accent)" : "var(--glass-stroke)",
                          opacity: active ? 1 : 0.5,
                        }}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center gap-3 text-[13px] text-ink-soft">
                  <span className="tabular-nums">{fmt(elapsed)}</span>
                  <span>·</span>
                  <span>{busy ? "transcribing…" : "listening"}</span>
                </div>
              </>
            )}
            {err && <div className="text-[12px]" style={{ color: "var(--danger)" }}>{err}</div>}
          </div>

          {/* ── transcript ───────────────────────────────────────── */}
          {(recording || transcript) && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Transcript</span>
                {transcript && <span className="text-[10px] text-ink-soft/60">{transcript.split(/\s+/).filter(Boolean).length} words</span>}
              </div>
              {recording ? (
                <div className="tile max-h-64 overflow-y-auto p-4 text-[14px] leading-relaxed text-ink">
                  {transcript || <span className="text-ink-soft">Listening… speak and your words will appear here.</span>}
                </div>
              ) : (
                <textarea
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Transcript (editable)…"
                  className="tile min-h-[8rem] w-full resize-y p-4 text-[14px] leading-relaxed text-ink outline-none"
                />
              )}
            </div>
          )}

          {/* ── notes ────────────────────────────────────────────── */}
          {canNotes && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">AI notes</span>
                <div className="ml-auto flex gap-2">
                  <GlassButton onClick={generateNotes} disabled={notesLoading} className="h-8 px-3 text-xs">
                    {notesLoading ? "Generating…" : notes ? "Regenerate" : "Generate notes"}
                  </GlassButton>
                  {notes && !notesLoading && (
                    <GlassButton accent onClick={saveToWorkspace} disabled={!!savedId} className="h-8 gap-1.5 px-3 text-xs">
                      <DocsIcon size={14} /> {savedId ? "Saved to Workspace ✓" : "Save to Workspace"}
                    </GlassButton>
                  )}
                </div>
              </div>
              {(notes || notesLoading) && (
                <div className="tile p-4 text-[14px] leading-relaxed text-ink">
                  {notes ? <Markdown content={notes} /> : <span className="text-ink-soft">Reading the transcript…</span>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </GlassPanel>
  );
}
