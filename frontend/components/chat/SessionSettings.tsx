"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { GlassButton } from "@/components/glass/GlassButton";
import { Check, ChevronLeft, ChevronRight, Close, Info, Memory as MemoryIcon, Plus, Settings, Star } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { PopoverPanel, PopoverTitle, useAnchoredPopover } from "@/components/shell/Popover";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { useChatModel } from "@/lib/useChatModel";

export type Persona = {
  id: string;
  label: string;
  system_prompt: string;
  builtin: boolean;
};

const MENU_W = 300;

type Props = {
  personaId: string | null;
  onPersona: (id: string | null) => void;
  remember: boolean;
  onRemember: (v: boolean) => void;
  onDistill: () => void;
  distilling: boolean;
  canDistill: boolean;
  distillMsg: string | null;
  /** False until hydration, so persisted prefs don't mismatch the static export. */
  mounted: boolean;
};

function Row({
  label,
  value,
  onClick,
  children,
}: {
  label: string;
  value?: string;
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  const inner = (
    <>
      <span className="text-[13px] text-ink">{label}</span>
      <span className="ml-auto flex items-center gap-1.5">
        {value && <span className="max-w-[130px] truncate text-[12px] text-ink-soft">{value}</span>}
        {children}
      </span>
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--accent-soft)]">
      {inner}
      <ChevronRight size={14} className="-ml-0.5 text-ink-soft" />
    </button>
  ) : (
    <div className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2">{inner}</div>
  );
}

/**
 * One control for everything about this conversation: model, persona, memory.
 *
 * These were four separate chips in the deck — the single densest source of clutter — so they
 * collapse behind a chip that shows the one thing worth reading at a glance (the active model)
 * plus a count of anything set away from its default. Model and persona open as a drill-down
 * inside the same panel rather than nested popovers, which would float two layers deep.
 */
export function SessionSettings({
  personaId,
  onPersona,
  remember,
  onRemember,
  onDistill,
  distilling,
  canDistill,
  distillMsg,
  mounted,
}: Props) {
  const qc = useQueryClient();
  const { model, installed, setModel, ready } = useChatModel();
  const { triggerRef, menuRef, open, rect, mounted: popMounted, toggle, setOpen } = useAnchoredPopover({
    width: MENU_W,
  });
  const [view, setView] = useState<"root" | "model" | "persona">("root");
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  // Always reopen on the root view; a drill-down left dangling is disorienting.
  useEffect(() => {
    if (!open) {
      setView("root");
      setCreating(false);
      setPreviewId(null);
    }
  }, [open]);

  const { data: personas = [] } = useQuery({
    queryKey: ["chat-personas"],
    queryFn: () => getJSON<Persona[]>("/api/m/chat/personas"),
    staleTime: 30_000,
  });

  const effectivePersona = mounted ? (personaId ?? "persona-default") : "persona-default";
  const activePersona = personas.find((p) => p.id === effectivePersona);
  const personaName = activePersona?.label ?? "Default";
  const modelName = installed.find((m) => m.id === model)?.name ?? model;

  // The badge counts settings that differ from their defaults, so the chip still says something
  // useful when its label is just a model name.
  const offDefault =
    (mounted && effectivePersona !== "persona-default" ? 1 : 0) + (mounted && remember ? 1 : 0);

  const createPersona = async () => {
    if (!label.trim() || !prompt.trim() || saving) return;
    setSaving(true);
    try {
      const p = await postJSON<Persona>("/api/m/chat/personas", {
        label: label.trim(),
        system_prompt: prompt.trim(),
      });
      await qc.invalidateQueries({ queryKey: ["chat-personas"] });
      onPersona(p.id);
      setLabel("");
      setPrompt("");
      setCreating(false);
      setView("root");
    } finally {
      setSaving(false);
    }
  };

  const removePersona = async (id: string) => {
    await fetch(`${API_BASE}/api/m/chat/personas/${id}`, { method: "DELETE" });
    if (effectivePersona === id) onPersona("persona-default");
    await qc.invalidateQueries({ queryKey: ["chat-personas"] });
  };

  const noModels = ready && installed.length === 0;

  return (
    <div ref={triggerRef} className="inline-flex">
      <GlassButton
        onClick={toggle}
        className="h-8 max-w-[210px] gap-1.5 px-2.5 text-xs"
        title="Model, persona and memory for this chat"
        aria-expanded={open}
      >
        <Settings size={14} className="shrink-0 text-ink-soft" />
        <span className="truncate">{noModels ? "No models" : modelName}</span>
        {offDefault > 0 && (
          <span
            className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full px-1 text-[10px] font-semibold"
            style={{ background: "var(--accent)", color: "var(--bg)" }}
            title={`${offDefault} setting${offDefault === 1 ? "" : "s"} away from default`}
          >
            {offDefault}
          </span>
        )}
      </GlassButton>

      {popMounted &&
        createPortal(
          <AnimatePresence>
            {open && rect && (
              <PopoverPanel rect={rect} panelRef={menuRef} width={MENU_W}>
                {view === "root" && (
                  <>
                    <PopoverTitle>This chat</PopoverTitle>
                    <div className="overflow-y-auto p-1.5">
                      <Row
                        label="Model"
                        value={noModels ? "none installed" : modelName}
                        onClick={() => setView("model")}
                      />
                      <Row label="Persona" value={personaName} onClick={() => setView("persona")} />
                      <div className="my-1 h-px" style={{ background: "var(--glass-stroke)" }} />
                      <Row label="Remember">
                        <button
                          onClick={() => onRemember(!remember)}
                          role="switch"
                          aria-checked={mounted && remember}
                          aria-label="Memory-aware chat"
                          title="Recall relevant memories about you, and learn new facts automatically"
                          className="relative h-5 w-9 rounded-full border transition-colors"
                          style={{
                            background: mounted && remember ? "var(--accent)" : "transparent",
                            borderColor: mounted && remember ? "var(--accent)" : "var(--glass-stroke)",
                          }}
                        >
                          <span
                            className="absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all"
                            style={{
                              left: mounted && remember ? 18 : 2,
                              background: mounted && remember ? "#fff" : "var(--text-secondary)",
                            }}
                          />
                        </button>
                      </Row>
                      <button
                        onClick={onDistill}
                        disabled={!canDistill}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] text-ink hover:bg-[var(--accent-soft)] disabled:opacity-40"
                        title="Distill this chat into long-term memory now"
                      >
                        <MemoryIcon size={14} className="text-ink-soft" />
                        {distilling ? "Saving…" : distillMsg || "Save to memory now"}
                      </button>
                    </div>
                  </>
                )}

                {view === "model" && (
                  <>
                    <button
                      onClick={() => setView("root")}
                      className="flex items-center gap-1.5 border-b border-[var(--glass-stroke)] px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70 hover:text-ink"
                    >
                      <ChevronLeft size={13} /> Model
                    </button>
                    <div className="flex-1 overflow-y-auto p-1.5">
                      {noModels && (
                        <p className="px-2 py-4 text-center text-xs text-ink-soft">
                          No models installed — pull one in Cookbook.
                        </p>
                      )}
                      {installed.map((m) => (
                        <button
                          key={m.id}
                          onClick={() => {
                            setModel(m.id);
                            setView("root");
                          }}
                          className="flex w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-left hover:bg-[var(--accent-soft)]"
                          style={m.id === model ? { background: "var(--accent-soft)" } : undefined}
                        >
                          <span className="w-4 shrink-0" style={{ color: "var(--accent)" }}>
                            {m.id === model && <Check size={13} />}
                          </span>
                          <span className="truncate text-[13px] text-ink">{m.name}</span>
                          {m.role === "default" && (
                            <Star size={11} className="ml-auto shrink-0 text-ink-soft" />
                          )}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {view === "persona" && (
                  <>
                    <button
                      onClick={() => (creating ? setCreating(false) : setView("root"))}
                      className="flex items-center gap-1.5 border-b border-[var(--glass-stroke)] px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70 hover:text-ink"
                    >
                      <ChevronLeft size={13} /> {creating ? "New persona" : "Persona"}
                    </button>
                    {!creating ? (
                      <>
                        <div className="flex-1 overflow-y-auto p-1.5">
                          {personas.map((p) => {
                            const isActive = p.id === effectivePersona;
                            return (
                              <div key={p.id}>
                                <div
                                  className="flex items-center gap-1 rounded-xl px-2 py-1.5"
                                  style={isActive ? { background: "var(--accent-soft)" } : undefined}
                                >
                                  <button
                                    onClick={() => {
                                      onPersona(p.id);
                                      setView("root");
                                    }}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                  >
                                    <span className="w-4 shrink-0" style={{ color: "var(--accent)" }}>
                                      {isActive && <Check size={13} />}
                                    </span>
                                    <span className="truncate text-[13px] text-ink">{p.label}</span>
                                  </button>
                                  <button
                                    onClick={() => setPreviewId((v) => (v === p.id ? null : p.id))}
                                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
                                    style={previewId === p.id ? { color: "var(--accent)" } : undefined}
                                    title="Show this persona's prompt"
                                    aria-label="Show prompt"
                                  >
                                    <Info size={16} />
                                  </button>
                                  {!p.builtin && (
                                    <IconButton onClick={() => removePersona(p.id)} aria-label="Delete persona">
                                      <Close size={13} />
                                    </IconButton>
                                  )}
                                </div>
                                {previewId === p.id && (
                                  <div
                                    className="mx-2 mb-1 mt-0.5 rounded-lg px-2.5 py-2 text-[12px] leading-relaxed text-ink-soft"
                                    style={{ background: "var(--glass-fill-strong)" }}
                                  >
                                    {p.system_prompt?.trim() || "No system prompt — a plain, neutral assistant."}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <div className="border-t border-[var(--glass-stroke)] p-1.5">
                          <button
                            onClick={() => setCreating(true)}
                            className="flex w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-[12.5px] text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
                          >
                            <Plus size={13} /> New persona
                          </button>
                        </div>
                      </>
                    ) : (
                      <div
                        className="space-y-1.5 p-2"
                        // Escape backs out of the form first, not the whole popover.
                        onKeyDown={(e) => {
                          if (e.key !== "Escape") return;
                          e.stopPropagation();
                          setCreating(false);
                        }}
                      >
                        <input
                          autoFocus
                          value={label}
                          onChange={(e) => setLabel(e.target.value)}
                          placeholder="Name (e.g. Legal reviewer)"
                          className="w-full rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[12.5px] text-ink outline-none placeholder:text-ink-soft/60"
                          style={{ background: "var(--glass-fill-strong)" }}
                        />
                        <textarea
                          value={prompt}
                          onChange={(e) => setPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) createPersona();
                          }}
                          rows={3}
                          placeholder="System prompt — how should it behave?"
                          className="w-full resize-none rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[12.5px] text-ink outline-none placeholder:text-ink-soft/60"
                          style={{ background: "var(--glass-fill-strong)" }}
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => {
                              setCreating(false);
                              setLabel("");
                              setPrompt("");
                            }}
                            className="text-[12px] text-ink-soft hover:text-ink"
                          >
                            Cancel
                          </button>
                          <GlassButton
                            accent
                            onClick={createPersona}
                            disabled={!label.trim() || !prompt.trim() || saving}
                            className="!h-7 gap-1 px-2.5 text-[12px]"
                          >
                            {saving ? "Saving…" : "Create"}
                          </GlassButton>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </PopoverPanel>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
