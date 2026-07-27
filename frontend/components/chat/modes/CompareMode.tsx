"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { ActionPill, ChatActions, SpeakToggle } from "@/components/chat/ChatActions";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Compare as CompareIcon, Eye, Plus, Send, Stop } from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { cn } from "@/lib/cn";
import { useCompare } from "@/lib/streaming/useCompare";
import { type InstalledModel, useChatModel } from "@/lib/useChatModel";
import { useAutoSpeak, useSpeech } from "@/lib/voice/useSpeech";

/** Vision-capable models (by catalog role or name family). They're for images — poor defaults for a
 *  text comparison, and one (llama3.2-vision) is known to fail to load in some Ollama builds. */
function isVisionModel(m: InstalledModel): boolean {
  if (m.role === "vision") return true;
  const n = m.id.toLowerCase();
  return /vision|llava|moondream|minicpm|vl\b/.test(n);
}

/** Compare mode of the Chat tab: run one prompt across several local models, blind, side-by-side. */
export function CompareMode({ switcher }: { switcher: ReactNode }) {
  const { installed } = useChatModel();
  const { columns, running, revealed, winner, setRevealed, setWinner, run, stop, reset } = useCompare();
  const speech = useSpeech();
  const [prompt, setPrompt] = useState("");
  const [lastPrompt, setLastPrompt] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  // With many answers side-by-side there's no single one to read — so Speak reads the model you pick.
  useAutoSpeak(winner != null ? columns[winner]?.text ?? "" : "", running, speech);

  useEffect(() => {
    if (selected.length === 0 && installed.length) {
      // Default to TEXT models — vision models answer text poorly and can fail to load entirely.
      const text = installed.filter((m) => !isVisionModel(m));
      const pool = text.length > 0 ? text : installed;
      setSelected(pool.slice(0, Math.min(3, pool.length)).map((m) => m.id));
    }
  }, [installed, selected.length]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const submit = () => {
    const p = prompt.trim();
    if (!p || selected.length < 1 || running) return;
    setLastPrompt(p);
    setPrompt(""); // clear the box the moment the run starts (matches Chat)
    run(p, selected);
  };
  const regenerate = () => {
    if (!lastPrompt || selected.length < 1 || running) return;
    run(lastPrompt, selected);
  };
  const newComparison = () => {
    speech.cancel();
    reset();
    setPrompt("");
  };

  const cols = Math.min(columns.length || 1, 3);

  return (
    <>
      <PanelHeader icon={CompareIcon} title="Compare" subtitle="Blind, side-by-side — same prompt, many models">
        {columns.length > 0 && (
          <GlassButton onClick={() => setRevealed(!revealed)} className="h-8 px-3 text-xs">
            {revealed ? "Hide models" : "Reveal models"}
          </GlassButton>
        )}
      </PanelHeader>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="tile p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">
            Models ({selected.length} selected)
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {installed.length === 0 && (
              <span className="text-sm text-ink-soft">No models installed — pull some in System → Get Models.</span>
            )}
            {installed.map((m) => {
              const on = selected.includes(m.id);
              const vision = isVisionModel(m);
              return (
                <button
                  key={m.id}
                  onClick={() => toggle(m.id)}
                  title={vision ? "Vision model — built for images, not text comparisons" : undefined}
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs"
                  style={{
                    background: on ? "var(--accent-soft)" : "var(--glass-fill-strong)",
                    borderColor: "var(--glass-stroke)",
                    color: "var(--text-primary)",
                    opacity: !on && vision ? 0.65 : 1,
                  }}
                >
                  {on ? "✓ " : ""}
                  {m.name}
                  {vision && <Eye size={12} className="text-ink-soft" />}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-ink-soft/70">
            Models stream at the same time when they fit in VRAM together — oversized pairs take turns loading.
          </p>
        </div>

        {columns.length > 0 && (
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
            {columns.map((c, i) => (
              <div
                key={i}
                className={cn("tile flex flex-col gap-2 p-3")}
                style={winner === i ? { boxShadow: "0 0 0 2px var(--accent), var(--shadow-soft)" } : undefined}
              >
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold text-ink">
                    {revealed ? c.model : `Model ${String.fromCharCode(65 + i)}`}
                  </span>
                  {c.running && <span className="text-[11px] text-ink-soft">streaming…</span>}
                  <button
                    onClick={() => setWinner(winner === i ? null : i)}
                    className="ml-auto rounded-full px-2 py-0.5 text-[11px]"
                    style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
                  >
                    {winner === i ? "🏆 Winner" : "Pick"}
                  </button>
                </div>
                <div className="min-h-[140px] text-[14px] leading-relaxed text-ink">
                  {c.error ? (
                    <span className="text-rose-400">{c.error}</span>
                  ) : c.text ? (
                    <Markdown content={c.text} />
                  ) : (
                    <span className="text-ink-soft">…</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--glass-stroke)] p-3">
        {switcher}
        {(columns.length > 0 || speech.supported) && !running && (
          <ChatActions className="mb-2">
            {columns.length > 0 && lastPrompt && (
              <ActionPill onClick={regenerate} title="Run the same prompt again">
                ↻ Regenerate
              </ActionPill>
            )}
            {columns.length > 0 && (
              <ActionPill onClick={newComparison} title="Clear and start a new comparison">
                <Plus size={13} /> New comparison
              </ActionPill>
            )}
            <SpeakToggle speech={speech} />
          </ChatActions>
        )}
        <div className="tile flex items-end gap-2 p-2">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="Prompt to compare across the selected models…"
            className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] text-ink outline-none placeholder:text-ink-soft/60"
          />
          <MicButton onText={(t) => setPrompt((p) => (p ? `${p} ${t}` : t))} />
          {running ? (
            <GlassButton accent onClick={stop} aria-label="Stop">
              <Stop />
            </GlassButton>
          ) : (
            <GlassButton accent onClick={submit} disabled={!prompt.trim() || selected.length < 1} aria-label="Run comparison">
              <Send />
            </GlassButton>
          )}
        </div>
      </div>
    </>
  );
}
