"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassButton } from "@/components/glass/GlassButton";
import { AlertIcon, Documents as DocsIcon, Mic, Stop } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { EmptyState } from "@/components/shell/EmptyState";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { parseSSE } from "@/lib/streaming/parseSSE";
import type { MicDevice } from "@/lib/voice/audio";
import { listMics } from "@/lib/voice/audio";
import type { VoiceStatus } from "@/lib/voice/stt";
import { usePrefs } from "@/store/prefs";
import { fmtElapsed, useVoice } from "@/store/voice";

/** The transcript plus (when they exist) the AI notes, as the note body gets written to Workspace. */
function noteBody(transcript: string, notes: string): string {
  const t = transcript.trim();
  const n = notes.trim();
  return n ? `${n}\n\n---\n\n## Full transcript\n\n${t}\n` : `${t}\n`;
}

/**
 * Meeting / lecture capture, living in Workspace because its output IS a workspace note.
 *
 * The recorder itself is NOT owned here — it lives in `store/voice.ts` at module level, so a
 * capture keeps running (and transcribing) while you navigate elsewhere. This surface subscribes
 * and renders; the shell's RecordingIndicator can stop it from anywhere.
 *
 * Stopping files the transcript as a note on its own. Capture used to end with the panel resetting
 * to "Nothing captured yet" — indistinguishable from never having pressed record — which meant a
 * failed transcription and a successful one looked identical, and a successful one still needed two
 * more clicks to survive. A recording you made is now always either on screen or in Workspace.
 */
export function DocCapture({ onOpenDoc }: { onOpenDoc?: (id: string) => void }) {
  const qc = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ["voice-status"],
    queryFn: () => getJSON<VoiceStatus>("/api/m/voice/status"),
    refetchInterval: (q) => ((q.state.data as VoiceStatus | undefined)?.loaded ? false : 4000),
  });

  const v = useVoice();
  const micDeviceId = usePrefs((s) => s.micDeviceId);
  const setMicDeviceId = usePrefs((s) => s.setMicDeviceId);
  const [mics, setMics] = useState<MicDevice[]>([]);
  const [notes, setNotes] = useState("");
  const [notesLoading, setNotesLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const notesAbort = useRef<AbortController | null>(null);

  // Keep the store's model in sync with the backend's chosen Whisper model.
  useEffect(() => {
    if (status?.model) v.setModel(status.model);
  }, [status?.model]); // eslint-disable-line react-hooks/exhaustive-deps

  // Device labels only exist once mic permission has been granted, so re-read after recording starts.
  useEffect(() => {
    void listMics().then(setMics);
  }, [v.recording]);

  useEffect(() => () => notesAbort.current?.abort(), []);

  const chooseModel = async (model: string) => {
    await postJSON("/api/m/voice/model", { model });
    qc.invalidateQueries({ queryKey: ["voice-status"] });
  };

  const generateNotes = async () => {
    if (!v.transcript.trim()) return;
    notesAbort.current?.abort();
    const ctrl = new AbortController();
    notesAbort.current = ctrl;
    setNotes("");
    setNotesLoading(true);
    setErr(null);
    let acc = "";
    try {
      const res = await fetch(`${API_BASE}/api/m/voice/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: v.transcript, title: v.title }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      for await (const frame of parseSSE(res)) {
        const f = frame as unknown as { type: string; content?: string; message?: string };
        if (f.type === "token") {
          acc += f.content ?? "";
          setNotes(acc);
        } else if (f.type === "error") setErr(f.message ?? "Note generation failed.");
      }
      // Fold the notes into the note that stopping already filed, so what's in Workspace is never
      // a stale transcript-only copy.
      if (acc.trim()) await v.saveNote(noteBody(v.transcript, acc));
    } catch (e) {
      if ((e as Error).name !== "AbortError") setErr("Couldn't generate notes.");
    } finally {
      if (notesAbort.current === ctrl) setNotesLoading(false);
    }
  };

  const hasTranscript = v.transcript.trim().length > 0;
  const idle = !v.recording && !v.finishing && !hasTranscript && !v.error;
  const stopped = !v.recording && !v.finishing;

  const micPicker = mics.length > 1 && (
    <select
      aria-label="Microphone"
      value={micDeviceId}
      onChange={(e) => setMicDeviceId(e.target.value)}
      disabled={v.recording}
      className="appearance-none bg-transparent text-[12px] text-ink outline-none disabled:opacity-50"
      title="Which microphone to record from"
    >
      <option value="">Default microphone</option>
      {mics.map((m) => (
        <option key={m.deviceId} value={m.deviceId}>
          {m.label}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 p-6">
          {status && !status.installed && (
            <div className="tile p-4 text-[13px] text-ink-soft">
              Local speech-to-text isn&apos;t installed. Add <span className="text-ink">faster-whisper</span> to the
              backend (it ships with the desktop app), then reload.
            </div>
          )}

          <div className="tile flex flex-col items-center gap-4 p-6 text-center">
            <input
              value={v.title}
              onChange={(e) => v.setTitle(e.target.value)}
              placeholder="Meeting or lecture title (optional)"
              className="w-full max-w-md bg-transparent text-center text-[15px] font-medium text-ink outline-none placeholder:text-ink-soft/50"
            />

            {!v.recording ? (
              <>
                <button
                  onClick={() => void v.start()}
                  disabled={(status && !status.installed) || v.finishing}
                  className="grid h-20 w-20 place-items-center rounded-full text-white shadow-[var(--shadow-soft)] transition-transform hover:scale-105 disabled:opacity-40"
                  style={{ background: "var(--bubble-user)" }}
                  aria-label="Start recording"
                >
                  <Mic size={32} />
                </button>
                <p className="max-w-sm text-[13px] text-ink-soft">
                  {v.finishing
                    ? "Finishing the transcript…"
                    : "Capture a meeting or lecture. GILD transcribes it live on your own machine, and saves it to Workspace when you stop. Recording keeps running while you work elsewhere in GILD."}
                </p>
              </>
            ) : (
              <>
                <button
                  onClick={() => void v.stop()}
                  className="relative grid h-20 w-20 place-items-center rounded-full text-white"
                  style={{ background: "var(--danger)" }}
                  aria-label="Stop recording"
                >
                  <span
                    className="absolute inset-0 rounded-full"
                    style={{
                      background: "var(--danger)",
                      opacity: 0.35,
                      transform: `scale(${1 + v.level * 0.6})`,
                      transition: "transform 0.1s",
                    }}
                  />
                  <Stop size={28} />
                </button>
                <div className="flex h-6 items-end gap-[3px]" aria-hidden="true">
                  {Array.from({ length: 28 }).map((_, i) => {
                    const active = v.level * 28 > i;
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
                  <span className="tabular-nums">{fmtElapsed(v.elapsed)}</span>
                  <span>·</span>
                  <span>{v.busy ? "transcribing…" : "listening"}</span>
                  {v.pending > 1 && <span>· {v.pending} segments queued</span>}
                </div>
              </>
            )}

            {/* A dead input is the single most common reason a capture produces nothing, and it is
                invisible without being told: the app looks like it is recording perfectly. */}
            {v.silent && v.recording && (
              <div
                className="flex w-full max-w-md items-start gap-2 rounded-xl border p-3 text-left text-[12px]"
                style={{ borderColor: "var(--warn)", background: "color-mix(in srgb, var(--warn) 10%, transparent)" }}
              >
                <span className="mt-0.5 shrink-0" style={{ color: "var(--warn)" }}>
                  <AlertIcon size={14} />
                </span>
                <span className="text-ink-soft">
                  <span className="font-medium text-ink">GILD isn&apos;t hearing anything.</span> This microphone is
                  sending silence — it may be muted, or the wrong input. Stop, pick another microphone below, and record
                  again.
                </span>
              </div>
            )}

            {(v.error || err) && (
              <div className="max-w-md text-[12px]" style={{ color: "var(--danger)" }}>
                {v.error || err}
              </div>
            )}
          </div>

          {(v.recording || v.finishing || hasTranscript) && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Transcript</span>
                {hasTranscript && (
                  <span className="text-[10px] text-ink-soft/60">
                    {v.transcript.split(/\s+/).filter(Boolean).length} words
                  </span>
                )}
                {v.finishing && <span className="text-[10px] text-ink-soft/60">finishing…</span>}
                {v.saving && <span className="text-[10px] text-ink-soft/60">saving…</span>}
                {!v.saving && stopped && v.savedDocId && (
                  <span className="text-[10px]" style={{ color: "var(--accent)" }}>
                    saved to Workspace
                  </span>
                )}
              </div>
              {v.recording || v.finishing ? (
                <div className="tile max-h-64 overflow-y-auto p-4 text-[14px] leading-relaxed text-ink">
                  {v.transcript || (
                    <span className="text-ink-soft">Listening… speak and your words will appear here.</span>
                  )}
                </div>
              ) : (
                <textarea
                  value={v.transcript}
                  onChange={(e) => v.setTranscript(e.target.value)}
                  placeholder="Transcript (editable)…"
                  className="tile min-h-[8rem] w-full resize-y p-4 text-[14px] leading-relaxed text-ink outline-none"
                />
              )}
              {stopped && hasTranscript && (
                <p className="px-0.5 text-[11px] text-ink-soft/70">
                  Edited the transcript? Press Save to update the note in Workspace.
                </p>
              )}
            </div>
          )}

          {(notes || notesLoading) && (
            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">AI notes</span>
              <div className="tile p-4 text-[14px] leading-relaxed text-ink">
                {notes ? <Markdown content={notes} /> : <span className="text-ink-soft">Reading the transcript…</span>}
              </div>
            </div>
          )}

          {idle && (
            <EmptyState
              icon={Mic}
              title="Nothing captured yet"
              subtitle="Press record to capture a meeting or lecture. Everything is transcribed locally and saved as a note you can search."
            />
          )}
        </div>
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        <ControlDeck
          items={[
            {
              key: "speech-model",
              group: "config",
              keep: 40,
              node: status?.installed ? (
                <div className="flex h-8 items-center gap-2 rounded-lg border border-[var(--glass-stroke)] px-2.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: status.loaded ? "var(--accent)" : "var(--text-secondary)" }}
                    title={status.loaded ? `Model loaded: ${status.loaded}` : "Model loads on first use"}
                  />
                  <select
                    aria-label="Speech model"
                    value={status.model}
                    onChange={(e) => chooseModel(e.target.value)}
                    className="appearance-none bg-transparent text-[12px] text-ink outline-none"
                    title="Whisper model — bigger is more accurate but slower"
                  >
                    {status.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null,
            },
            {
              key: "mic",
              group: "config",
              keep: 30,
              node: micPicker ? (
                <div className="flex h-8 items-center gap-2 rounded-lg border border-[var(--glass-stroke)] px-2.5">
                  <span className="shrink-0 text-ink-soft">
                    <Mic size={13} />
                  </span>
                  {micPicker}
                </div>
              ) : null,
            },
            ...(stopped && hasTranscript
              ? [
                  {
                    key: "notes",
                    group: "action" as const,
                    keep: 90,
                    node: (
                      <GlassButton onClick={generateNotes} disabled={notesLoading} className="h-8 px-3 text-xs">
                        {notesLoading ? "Generating…" : notes ? "Regenerate notes" : "Generate notes"}
                      </GlassButton>
                    ),
                  },
                  {
                    key: "save",
                    group: "action" as const,
                    keep: 100,
                    node: (
                      <GlassButton
                        accent
                        onClick={() => void v.saveNote(noteBody(v.transcript, notes))}
                        disabled={v.saving}
                        className="h-8 gap-1.5 px-3 text-xs"
                        title={v.savedDocId ? "Update this capture's note in Workspace" : "File this capture as a Workspace note"}
                      >
                        <DocsIcon size={14} /> {v.saving ? "Saving…" : v.savedDocId ? "Save" : "Save as note"}
                      </GlassButton>
                    ),
                  },
                  ...(v.savedDocId
                    ? [
                        {
                          key: "open",
                          group: "action" as const,
                          keep: 80,
                          node: (
                            <GlassButton
                              onClick={() => onOpenDoc?.(v.savedDocId!)}
                              className="h-8 px-3 text-xs"
                              title="Open the note this capture was saved to"
                            >
                              Open note
                            </GlassButton>
                          ),
                        },
                      ]
                    : []),
                  {
                    key: "discard",
                    group: "action" as const,
                    keep: 20,
                    node: (
                      <GlassButton
                        onClick={() => void v.discard()}
                        className="h-8 px-3 text-xs"
                        title={
                          v.savedDocId
                            ? "Discard this capture and delete the note it was saved to"
                            : "Discard this capture"
                        }
                      >
                        {v.savedDocId ? "Discard & delete note" : "Discard"}
                      </GlassButton>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </div>
  );
}
