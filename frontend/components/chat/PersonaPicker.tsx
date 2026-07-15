"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { GlassButton } from "@/components/glass/GlassButton";
import { Info, Plus } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { API_BASE, getJSON, postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

export type Persona = {
  id: string;
  label: string;
  system_prompt: string;
  builtin: boolean;
};

const MENU_W = 288; // w-72

/**
 * Header dropdown to select the chat persona and manage custom ones. The menu is PORTALED to
 * document.body with fixed positioning off the trigger's rect — so it overlays everything and
 * receives clicks regardless of header stacking/containment (an absolute child got trapped
 * under later-painted body content). Same idea as the Screen Sage capture overlay.
 */
export function PersonaPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const qc = useQueryClient();
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top: number; left: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Prompt preview: hover the ⓘ to peek, click to pin it open.
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  useEffect(() => setMounted(true), []);

  // Reset transient UI when the menu closes.
  useEffect(() => {
    if (!open) {
      setCreating(false);
      setPinnedId(null);
      setHoveredId(null);
    }
  }, [open]);

  const { data: personas = [] } = useQuery({
    queryKey: ["chat-personas"],
    queryFn: () => getJSON<Persona[]>("/api/m/chat/personas"),
    staleTime: 30_000,
  });

  const active = personas.find((p) => p.id === (value ?? "persona-default"));

  const place = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - MENU_W - 8));
    setRect({ top: r.bottom + 8, left });
  };
  const toggle = () => {
    if (open) {
      setOpen(false);
    } else {
      place();
      setOpen(true);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") (creating ? setCreating(false) : setOpen(false));
    };
    const reflow = () => place();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", reflow);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", reflow);
    };
  }, [open, creating]);

  // Keep the menu open on select so the active-highlight can visibly slide to the new persona.
  const select = (id: string) => onChange(id);

  const create = async () => {
    if (!label.trim() || !prompt.trim() || saving) return;
    setSaving(true);
    try {
      const p = await postJSON<Persona>("/api/m/chat/personas", {
        label: label.trim(),
        system_prompt: prompt.trim(),
      });
      await qc.invalidateQueries({ queryKey: ["chat-personas"] });
      onChange(p.id);
      setLabel("");
      setPrompt("");
      setCreating(false);
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    await fetch(`${API_BASE}/api/m/chat/personas/${id}`, { method: "DELETE" });
    if (value === id) onChange("persona-default");
    await qc.invalidateQueries({ queryKey: ["chat-personas"] });
  };

  return (
    <div ref={triggerRef} className="inline-flex">
      <GlassButton
        onClick={toggle}
        className="h-8 max-w-[170px] gap-1.5 px-3 text-xs"
        title={active?.system_prompt || "Persona — no system prompt (plain assistant)"}
      >
        <span className="shrink-0 text-ink-soft">Persona:</span>
        <span className="truncate">{active?.label ?? "Default"}</span>
        <span className="shrink-0 text-[9px] text-ink-soft">▾</span>
      </GlassButton>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && rect && (
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={SNAPPY}
                className="fixed z-[9999] flex max-h-[70vh] w-72 flex-col overflow-hidden rounded-2xl border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)]"
                style={{
                  top: rect.top,
                  left: rect.left,
                  background: "var(--glass-fill-strong)",
                  backdropFilter: "blur(14px)",
                  WebkitBackdropFilter: "blur(14px)",
                }}
              >
                <div className="border-b border-[var(--glass-stroke)] px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                  Persona
                </div>

                <div className="flex-1 overflow-y-auto p-1.5">
                  {personas.map((p) => {
                    const isActive = p.id === (value ?? "persona-default");
                    const previewOpen = pinnedId === p.id || hoveredId === p.id;
                    return (
                      <div key={p.id} className="rounded-xl">
                        <div className="group relative flex items-center gap-1 rounded-xl px-2 py-1.5">
                          {isActive && (
                            <motion.span
                              layoutId="persona-active"
                              transition={SNAPPY}
                              className="absolute inset-0 rounded-xl"
                              style={{ background: "var(--accent-soft)" }}
                            />
                          )}
                          <button onClick={() => select(p.id)} className="relative z-10 min-w-0 flex-1 text-left">
                            <span className="flex items-center gap-1.5">
                              <span className="w-3 text-[11px]" style={{ color: "var(--accent)" }}>
                                {isActive ? "✓" : ""}
                              </span>
                              <span className="truncate text-[13px] text-ink">{p.label}</span>
                              {p.builtin && (
                                <span className="ml-auto shrink-0 text-[9px] uppercase tracking-wide text-ink-soft/60">
                                  built-in
                                </span>
                              )}
                            </span>
                          </button>
                          <button
                            onMouseEnter={() => setHoveredId(p.id)}
                            onMouseLeave={() => setHoveredId((h) => (h === p.id ? null : h))}
                            onClick={() => setPinnedId((v) => (v === p.id ? null : p.id))}
                            className="relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
                            style={previewOpen ? { color: "var(--accent)" } : undefined}
                            title="Show this persona's prompt"
                            aria-label="Show prompt"
                          >
                            <Info size={19} />
                          </button>
                          {!p.builtin && (
                            <IconButton onClick={() => remove(p.id)} aria-label="Delete persona">
                              ✕
                            </IconButton>
                          )}
                        </div>
                        <AnimatePresence initial={false}>
                          {previewOpen && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={SNAPPY}
                              className="overflow-hidden"
                            >
                              <div
                                className="mx-2 mb-1 mt-0.5 rounded-lg px-2.5 py-2 text-[12px] leading-relaxed text-ink-soft"
                                style={{ background: "var(--glass-fill-strong)" }}
                              >
                                {p.system_prompt?.trim() || "No system prompt — a plain, neutral assistant."}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>

                <div className="border-t border-[var(--glass-stroke)] p-1.5">
                  {!creating ? (
                    <button
                      onClick={() => setCreating(true)}
                      className="flex w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-[12.5px] text-ink-soft hover:bg-[var(--glass-fill-strong)] hover:text-ink"
                    >
                      <Plus size={13} /> New persona
                    </button>
                  ) : (
                    <div className="space-y-1.5 p-1">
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
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) create();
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
                          onClick={create}
                          disabled={!label.trim() || !prompt.trim() || saving}
                          className="!h-7 gap-1 px-2.5 text-[12px]"
                        >
                          {saving ? "Saving…" : "Create"}
                        </GlassButton>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
