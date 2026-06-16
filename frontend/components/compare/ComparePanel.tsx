"use client";

import { useEffect, useState } from "react";

import { Markdown } from "@/components/chat/Markdown";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Compare as CompareIcon, Send, Stop } from "@/components/icons";
import { cn } from "@/lib/cn";
import { useCompare } from "@/lib/streaming/useCompare";
import { useChatModel } from "@/lib/useChatModel";

export function ComparePanel() {
  const { installed } = useChatModel();
  const { columns, running, revealed, winner, setRevealed, setWinner, run, stop } = useCompare();
  const [prompt, setPrompt] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (selected.length === 0 && installed.length) {
      setSelected(installed.slice(0, Math.min(3, installed.length)).map((m) => m.id));
    }
  }, [installed, selected.length]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const submit = () => {
    if (!prompt.trim() || selected.length < 1 || running) return;
    run(prompt, selected);
  };

  const cols = Math.min(columns.length || 1, 3);

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center gap-2 border-b border-[var(--glass-stroke)] px-4 py-3">
        <CompareIcon className="text-accent" />
        <div className="mr-auto">
          <h1 className="text-sm font-semibold text-ink">Compare</h1>
          <p className="text-[11px] text-ink-soft">Blind, side-by-side — same prompt, many models</p>
        </div>
        {columns.length > 0 && (
          <button
            onClick={() => setRevealed(!revealed)}
            className="rounded-full border border-[var(--glass-stroke)] px-3 py-1.5 text-xs text-ink"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            {revealed ? "Hide models" : "Reveal models"}
          </button>
        )}
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="tile p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">
            Models ({selected.length} selected)
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {installed.length === 0 && (
              <span className="text-sm text-ink-soft">No models installed — pull some in Cookbook.</span>
            )}
            {installed.map((m) => {
              const on = selected.includes(m.id);
              return (
                <button
                  key={m.id}
                  onClick={() => toggle(m.id)}
                  className="rounded-full border px-3 py-1.5 text-xs"
                  style={{
                    background: on ? "var(--accent-soft)" : "var(--glass-fill-strong)",
                    borderColor: "var(--glass-stroke)",
                    color: "var(--text-primary)",
                  }}
                >
                  {on ? "✓ " : ""}
                  {m.name}
                </button>
              );
            })}
          </div>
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
        <p className="px-2 pt-1.5 text-center text-[11px] text-ink-soft/60">
          Columns are blind (Model A/B/C). Read first, then reveal — no bias.
        </p>
      </div>
    </GlassPanel>
  );
}
