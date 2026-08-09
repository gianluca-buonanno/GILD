"use client";

import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ActionPill, SpeakToggle } from "@/components/chat/ChatActions";
import { CopyButton } from "@/components/chat/CopyButton";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { Eye, Plus, Refresh, Send, Stop } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { getJSON, postJSON } from "@/lib/api";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";
import {
  captureScreenFrame,
  cropRegion,
  supportsCapture,
  type CaptureFrame,
  type Crop,
} from "@/lib/vision/capture";
import { useScreenSage, type SageMode } from "@/lib/vision/useScreenSage";

import { CaptureOverlay } from "./CaptureOverlay";

type VModel = { id: string; name: string };
type Region = { x: number; y: number; w: number; h: number };

const MODES: { id: SageMode; label: string }[] = [
  { id: "describe", label: "Describe" },
  { id: "ocr", label: "Read text" },
  { id: "explain", label: "Explain" },
  { id: "ask", label: "Ask" },
];

export function ScreenSagePanel({ switcher }: { switcher?: ReactNode }) {
  const sage = useScreenSage();
  const speech = useSpeech();
  const promptRef = useRef<HTMLTextAreaElement>(null);
  useAutoSpeak(sage.answer, sage.busy, speech);
  const [frame, setFrame] = useState<CaptureFrame | null>(null);
  const [overlay, setOverlay] = useState(false);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [mode, setMode] = useState<SageMode>("describe");
  const [answerMode, setAnswerMode] = useState<SageMode>("describe");
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [capErr, setCapErr] = useState<string | null>(null);

  const { data: models = [] } = useQuery({
    queryKey: ["vision-models"],
    queryFn: () => getJSON<VModel[]>("/api/m/vision/models"),
    refetchInterval: 15000,
  });
  const { data: pref } = useQuery({
    queryKey: ["vision-preference"],
    queryFn: () => getJSON<{ model: string | null }>("/api/m/vision/preference"),
  });

  // Initialise from the shared preference (used by Documents OCR too), else the strongest installed.
  useEffect(() => {
    if (model || models.length === 0) return;
    if (pref?.model && models.some((m) => m.id === pref.model)) setModel(pref.model);
    else setModel(models[0].id);
  }, [models, pref, model]);

  // Persist the choice so Screen Sage AND Documents OCR share one vision model.
  const chooseModel = (id: string) => {
    setModel(id);
    void postJSON("/api/m/vision/preference", { model: id }).catch(() => {});
  };

  const hasVision = models.length > 0;

  const startCapture = async () => {
    setCapErr(null);
    // Discard any prior frame up front so a failed/cancelled capture can never leave a stale
    // screenshot behind the overlay (the overlay needs `frame`, so this also hides it).
    setOverlay(false);
    setFrame(null);
    if (!supportsCapture()) {
      // navigator.mediaDevices is undefined outside a secure context (e.g. opened over a LAN IP
      // instead of localhost). Point the user back to the loopback origin or the desktop app.
      setCapErr(
        "Screen capture isn't available here. Open GILD at http://127.0.0.1:8000 in Chrome or Edge, or use the GILD desktop app.",
      );
      return;
    }
    try {
      const f = await captureScreenFrame();
      setFrame(f);
      setOverlay(true);
    } catch (e) {
      const err = e as { name?: string; message?: string };
      const msg = (err?.message || "").toLowerCase();
      // NotAllowedError covers BOTH a benign user-dismiss AND a genuine OS/browser policy block
      // (Windows screen-recording permission off, permissions-policy, etc.). Distinguish them so a
      // real block never fails silently and looks like a mysterious "security restriction".
      const blocked = /policy|disallowed|denied by|by system|not supported|not allowed by the user agent/.test(msg);
      if (err?.name === "NotAllowedError" && !blocked) return; // user dismissed the picker — fine
      if (blocked) {
        setCapErr(
          "Screen capture is blocked by your browser or Windows. In Windows Settings → Privacy & security → Screen recording, allow your browser (or the GILD desktop app), then try again.",
        );
        return;
      }
      setCapErr(err?.message ?? "Screen capture failed.");
    }
  };

  const run = (m: SageMode, c: Crop | null = crop) => {
    if (!c) return;
    setAnswerMode(m);
    sage.ask({ image: c.base64, mode: m, prompt, model });
  };

  const onConfirm = (region: Region) => {
    if (!frame) return;
    const c = cropRegion(frame.canvas, region);
    setCrop(c);
    setOverlay(false);
    sage.reset();
    if (mode !== "ask") run(mode, c); // instant answer for the quick modes
  };

  const pickMode = (m: SageMode) => {
    setMode(m);
    if (m !== "ask" && crop) run(m);
  };

  const submitAsk = () => {
    if (!crop || !prompt.trim()) return;
    setMode("ask");
    run("ask");
  };

  return (
    <>
      <PanelHeader
        icon={Eye}
        title="Screen Sage"
        subtitle="Local vision copilot · only the box you draw ever leaves the screen"
      />

      <div className="flex-1 overflow-y-auto p-4">
        {!crop ? (
          <div className="grid h-full place-items-center">
            <div className="max-w-md text-center">
              <div className="mx-auto grid h-16 w-16 place-items-center rounded-3xl" style={{ background: "var(--accent-soft)" }}>
                <Eye className="text-accent" size={30} />
              </div>
              <h2 className="mt-4 text-xl font-semibold text-ink">Ask about anything on your screen</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm text-ink-soft">
                Capture your screen, draw a box around a region, and a vision model on your own GPU reads it —
                transcribe text, describe, explain, or debug. Only the pixels inside the box are sent; the rest is
                discarded and never leaves this machine.
              </p>
              <button
                onClick={startCapture}
                className="mt-5 inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-semibold text-white shadow-[var(--shadow-soft)]"
                style={{ background: "var(--bubble-user)" }}
              >
                <Eye size={16} /> Capture screen
              </button>
              {capErr && <div className="mt-3 text-[12px] text-[var(--danger)]">{capErr}</div>}
              {!hasVision && (
                <div className="mt-4 rounded-xl border border-[var(--glass-stroke)] p-3 text-[12px] text-ink-soft">
                  No vision model installed yet. Open <span className="text-ink">System → Get Models</span> and pull
                  <span className="text-ink"> qwen2.5-vl</span> — the best local OCR (it also powers Documents OCR).
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-4">
            {/* the fenced crop */}
            <div className="tile overflow-hidden p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={crop.dataUrl} alt="Captured selection" className="mx-auto max-h-72 rounded-lg object-contain" />
            </div>

            {/* mode + model controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-[var(--glass-stroke)] p-0.5" style={{ background: "var(--glass-fill-strong)" }}>
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => pickMode(m.id)}
                    className="rounded-md px-2.5 py-1 text-[12px]"
                    style={mode === m.id ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="ml-auto flex items-center gap-2">
                {hasVision ? (
                  <select
                    aria-label="Vision model"
                    title="Vision model — shared with Documents OCR"
                    value={model ?? ""}
                    onChange={(e) => chooseModel(e.target.value)}
                    className="rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[12px] text-ink outline-none"
                    style={{ background: "var(--glass-fill-strong)" }}
                  >
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[12px]" style={{ color: "var(--warn)" }}>
                    No vision model — install one in Get Models
                  </span>
                )}
              </div>
            </div>

            {/* ask box */}
            <div className="tile flex items-end gap-2 p-2">
              <textarea
                ref={promptRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submitAsk();
                  }
                }}
                rows={1}
                placeholder="Ask a question about this selection…"
                className="max-h-32 flex-1 resize-none bg-transparent px-2 py-1.5 text-[14px] text-ink outline-none placeholder:text-ink-soft/60"
              />
              <MicButton size={9} onText={(t) => setPrompt((p) => (p ? `${p} ${t}` : t))} />
              {sage.busy ? (
                <button onClick={sage.stop} className="grid h-9 w-9 place-items-center rounded-xl text-white" style={{ background: "var(--danger)" }}>
                  <Stop size={16} />
                </button>
              ) : (
                <button
                  onClick={submitAsk}
                  disabled={!prompt.trim() || !hasVision}
                  className="grid h-9 w-9 place-items-center rounded-xl text-white disabled:opacity-40"
                  style={{ background: "var(--bubble-user)" }}
                >
                  <Send size={16} />
                </button>
              )}
            </div>

            {/* answer */}
            {sage.error && (
              <div className="rounded-xl px-3 py-2 text-[13px]" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                {sage.error}
              </div>
            )}
            {(sage.answer || sage.busy) && (
              <div className="tile p-4 text-[15px] leading-relaxed text-ink">
                {sage.answer ? (
                  answerMode === "ocr" ? (
                    <pre className="whitespace-pre-wrap break-words font-mono text-[13px] text-ink">{sage.answer}</pre>
                  ) : (
                    <Markdown content={sage.answer} />
                  )
                ) : (
                  <span className="text-ink-soft">Looking…</span>
                )}
              </div>
            )}

          </div>
        )}
      </div>

      {/* Every control in one row at the bottom — "New capture" used to live here AND in the
          header; this is now the only one. */}
      <div className="border-t border-[var(--glass-stroke)] p-3">
        {switcher}
        <ControlDeck
          items={[
            ...(sage.answer && !sage.busy
              ? [
                  {
                    key: "regenerate",
                    group: "action" as const,
                    keep: 100,
                    node: (
                      <ActionPill onClick={() => run(answerMode)} title="Run this again on the current selection">
                        <Refresh size={13} /> Regenerate
                      </ActionPill>
                    ),
                  },
                  {
                    key: "copy",
                    group: "action" as const,
                    keep: 50,
                    node: <CopyButton text={sage.answer} variant="pill" label="Copy answer" />,
                  },
                ]
              : []),
            {
              key: "capture",
              group: "action",
              keep: 90,
              node: (
                <ActionPill onClick={startCapture} title="Capture a new region">
                  <Plus size={13} /> New capture
                </ActionPill>
              ),
            },
            { key: "speak", group: "action", keep: 30, node: <SpeakToggle speech={speech} /> },
          ]}
        />
      </div>

      {overlay && frame && (
        <CaptureOverlay frame={frame} onCancel={() => setOverlay(false)} onConfirm={onConfirm} />
      )}
    </>
  );
}
