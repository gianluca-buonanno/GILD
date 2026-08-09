"use client";

import { AnimatePresence } from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { ActionPill, SpeakToggle } from "@/components/chat/ChatActions";
import { CopyButton } from "@/components/chat/CopyButton";
import { Markdown } from "@/components/chat/Markdown";
import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Check, ChevronDown, Compare as CompareIcon, Eye, Plus, Refresh, Send, Star, Stop } from "@/components/icons";
import { ControlDeck } from "@/components/shell/ControlDeck";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { PopoverPanel, PopoverTitle, useAnchoredPopover } from "@/components/shell/Popover";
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

const MODELS_MENU_W = 288;

/** Model selection, as a deck popover. It used to be a tile in the scroll body — a third place
 *  to look for controls — so it now lives in the deck with everything else. */
function ModelMultiSelect({
  installed,
  selected,
  onToggle,
}: {
  installed: InstalledModel[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const { triggerRef, menuRef, open, rect, mounted, toggle } = useAnchoredPopover({
    width: MODELS_MENU_W,
  });

  return (
    <div ref={triggerRef} className="inline-flex">
      <GlassButton onClick={toggle} className="h-8 gap-1.5 px-3 text-xs" title="Choose which models to compare">
        Models · {selected.length}
        <ChevronDown size={12} className="text-ink-soft" />
      </GlassButton>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && rect && (
              <PopoverPanel rect={rect} panelRef={menuRef} width={MODELS_MENU_W}>
                <PopoverTitle>Models to compare</PopoverTitle>
                <div className="flex-1 overflow-y-auto p-1.5">
                  {installed.length === 0 && (
                    <p className="px-2 py-4 text-center text-xs text-ink-soft">
                      No models installed — pull some in System → Get Models.
                    </p>
                  )}
                  {installed.map((m) => {
                    const on = selected.includes(m.id);
                    const vision = isVisionModel(m);
                    return (
                      <button
                        key={m.id}
                        onClick={() => onToggle(m.id)}
                        title={vision ? "Vision model — built for images, not text comparisons" : undefined}
                        className="flex w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--accent-soft)]"
                        style={on ? { background: "var(--accent-soft)" } : undefined}
                      >
                        <span className="w-4 shrink-0" style={{ color: "var(--accent)" }}>
                          {on && <Check size={13} />}
                        </span>
                        <span className="truncate text-[13px] text-ink" style={!on && vision ? { opacity: 0.65 } : undefined}>
                          {m.name}
                        </span>
                        {vision && <Eye size={12} className="ml-auto shrink-0 text-ink-soft" />}
                      </button>
                    );
                  })}
                </div>
                <p className="border-t border-[var(--glass-stroke)] px-3 py-2 text-[11px] text-ink-soft/70">
                  Models stream at the same time when they fit in VRAM together — oversized pairs take
                  turns loading.
                </p>
              </PopoverPanel>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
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
      <PanelHeader icon={CompareIcon} title="Compare" subtitle="Blind, side-by-side — same prompt, many models" />

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {columns.length === 0 && (
          <div className="grid h-full place-items-center px-6 text-center">
            <div>
              <h2 className="text-lg font-semibold text-ink">Compare models side by side</h2>
              <p className="mx-auto mt-1 max-w-sm text-sm text-ink-soft">
                Pick models from the Models control below, then send a prompt — every answer streams
                blind so you judge the output, not the name.
              </p>
            </div>
          </div>
        )}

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
                  <span className="ml-auto flex items-center gap-1">
                    {!c.running && !!c.text && <CopyButton text={c.text} label="Copy this answer" />}
                    <button
                      onClick={() => setWinner(winner === i ? null : i)}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]"
                      style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}
                      title={winner === i ? "Clear the winner" : "Mark this answer as the winner"}
                    >
                      {winner === i ? (
                        <>
                          <Star size={11} /> Winner
                        </>
                      ) : (
                        "Pick"
                      )}
                    </button>
                  </span>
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
        <ControlDeck
          className="mb-2"
          items={[
            {
              key: "models",
              group: "config",
              keep: 90,
              node: (
                <ModelMultiSelect
                  installed={installed}
                  selected={selected}
                  onToggle={toggle}
                />
              ),
            },
            ...(columns.length > 0
              ? [
                  {
                    key: "reveal",
                    group: "config" as const,
                    keep: 40,
                    node: (
                      <GlassButton onClick={() => setRevealed(!revealed)} className="h-8 px-3 text-xs">
                        {revealed ? "Hide models" : "Reveal models"}
                      </GlassButton>
                    ),
                  },
                ]
              : []),
            ...(columns.length > 0 && lastPrompt && !running
              ? [
                  {
                    key: "regenerate",
                    group: "action" as const,
                    keep: 100,
                    node: (
                      <ActionPill onClick={regenerate} title="Run the same prompt again">
                        <Refresh size={13} /> Regenerate
                      </ActionPill>
                    ),
                  },
                ]
              : []),
            ...(columns.length > 0 && !running
              ? [
                  {
                    key: "new",
                    group: "action" as const,
                    keep: 80,
                    node: (
                      <ActionPill onClick={newComparison} title="Clear and start a new comparison">
                        <Plus size={13} /> New comparison
                      </ActionPill>
                    ),
                  },
                ]
              : []),
            { key: "speak", group: "action", keep: 30, node: <SpeakToggle speech={speech} /> },
          ]}
        />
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
