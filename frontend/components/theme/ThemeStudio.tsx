"use client";

import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { Palette } from "@/components/icons";
import { SNAPPY } from "@/lib/motion";
import { THEME_GROUPS, THEME_MAP } from "@/lib/theme/themes";
import { type Customization, useTheme } from "@/store/theme";

function toHex(c: string): string {
  const v = c.trim();
  if (v.startsWith("#")) return v.length === 4 ? "#" + [...v.slice(1)].map((x) => x + x).join("") : v.slice(0, 7);
  const m = v.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(",").map((s) => parseInt(s.trim(), 10));
    return (
      "#" +
      p
        .slice(0, 3)
        .map((n) => Math.max(0, Math.min(255, n || 0)).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  return "#888888";
}
function readVar(name: string, fb = "#888888"): string {
  if (typeof window === "undefined") return fb;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name);
  return v ? toHex(v) : fb;
}
function readPx(name: string, fb: number): number {
  if (typeof window === "undefined") return fb;
  const n = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isNaN(n) ? fb : n;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5 text-[12px]">
      <span className="text-ink-soft">{label}</span>
      {children}
    </label>
  );
}
function Slider({ value, onChange, min = 0, max = 1, step = 0.05 }: { value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-1.5 w-36 cursor-pointer accent-[var(--accent)]"
    />
  );
}
function Color({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      type="color"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 w-10 cursor-pointer rounded-md border border-[var(--glass-stroke)] bg-transparent p-0.5"
    />
  );
}
function Check({ checked, onChange }: { checked: boolean; onChange: (b: boolean) => void }) {
  return (
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
  );
}

export function ThemeStudio() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const themeId = useTheme((s) => s.themeId);
  const setTheme = useTheme((s) => s.setTheme);
  const customs = useTheme((s) => s.customs);
  const patch = useTheme((s) => s.patch);
  const resetCustom = useTheme((s) => s.resetCustom);
  const forks = useTheme((s) => s.forks);
  const saveFork = useTheme((s) => s.saveFork);
  const deleteFork = useTheme((s) => s.deleteFork);
  const cursorFx = useTheme((s) => s.cursorFx);
  const setCursorFx = useTheme((s) => s.setCursorFx);
  const clickFx = useTheme((s) => s.clickFx);
  const setClickFx = useTheme((s) => s.setClickFx);

  const [presetName, setPresetName] = useState("");
  const [copied, setCopied] = useState(false);
  const [advanced, setAdvanced] = useState(false);

  const theme = THEME_MAP[themeId];
  const c: Customization = customs[themeId] ?? {};
  const set = (p: Customization) => patch(themeId, p);
  const hasFx = !!theme && theme.fx.kind !== "none" && theme.fx.kind !== "blobs";

  const snapshot = () => JSON.stringify({ theme: themeId, custom: customs[themeId] ?? {} }, null, 2);
  const copyPreset = () => {
    navigator.clipboard?.writeText(snapshot()).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const downloadPreset = () => {
    const blob = new Blob([snapshot()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gild-theme-${themeId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importFile = async (f: File) => {
    try {
      const obj = JSON.parse(await f.text());
      const base = obj.theme && THEME_MAP[obj.theme] ? obj.theme : themeId;
      setTheme(base);
      if (obj.custom) patch(base, obj.custom);
    } catch {
      /* ignore malformed file */
    }
  };
  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    saveFork({ id: `custom:${Date.now().toString(36)}`, name, from: themeId, custom: customs[themeId] ?? {} });
    setPresetName("");
  };
  const applyFork = (f: { from: string; custom: Customization }) => {
    setTheme(f.from);
    patch(f.from, f.custom);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  let fileRef: HTMLInputElement | null = null;

  return (
    <>
      <motion.button
        aria-label="Themes"
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.95 }}
        transition={SNAPPY}
        onClick={() => setOpen((o) => !o)}
        className="grid h-9 w-9 place-items-center rounded-full border border-[var(--glass-stroke)] text-ink"
        style={{ background: "var(--glass-fill-strong)" }}
      >
        <Palette />
      </motion.button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={() => setOpen(false)}
                className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4 backdrop-blur-sm"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.97, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: 8 }}
                  transition={SNAPPY}
                  onClick={(e) => e.stopPropagation()}
                  className="glass flex max-h-[85vh] w-[360px] flex-col overflow-hidden rounded-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--glass-stroke)] px-3 py-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                      Theme Studio
                    </span>
                    <button onClick={() => setOpen(false)} aria-label="Close" className="rounded-full px-1.5 text-ink-soft hover:text-ink">
                      ✕
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-3">
                    {(["Live", "Static"] as const).map((section) => (
                      <div key={section}>
                        <div className="mb-1 mt-1 flex items-center gap-2 px-1">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                            {section === "Live" ? "Live wallpapers" : "Static"}
                          </span>
                          <span className="h-px flex-1 bg-[var(--glass-stroke)]" />
                        </div>
                        {THEME_GROUPS.filter((g) => g.section === section).map((g) => (
                          <div key={g.label} className="mb-2.5">
                            <div className="mb-1 px-1 text-[10px] font-medium uppercase tracking-wider text-ink-soft/55">
                              {g.label}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              {g.ids
                                .map((id) => THEME_MAP[id])
                                .filter(Boolean)
                                .map((t) => {
                                  const active = t.id === themeId;
                                  return (
                                    <motion.button
                                      key={t.id}
                                      onClick={() => setTheme(t.id)}
                                      whileHover={{ y: -2 }}
                                      whileTap={{ scale: 0.97 }}
                                      transition={SNAPPY}
                                      className="relative flex items-center gap-2 rounded-xl border p-2 text-left"
                                      style={{
                                        borderColor: active ? "var(--accent)" : "var(--glass-stroke)",
                                        background: "var(--glass-fill-strong)",
                                      }}
                                    >
                                      <span
                                        className="h-8 w-8 shrink-0 rounded-lg"
                                        style={{ background: t.swatch, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.15)" }}
                                      />
                                      <span className="block min-w-0 truncate text-[13px] font-medium text-ink">{t.name}</span>
                                      {active && (
                                        <span className="absolute right-2 top-2 h-2 w-2 rounded-full" style={{ background: "var(--accent)" }} />
                                      )}
                                    </motion.button>
                                  );
                                })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}

                    <div className="mb-1 mt-4 flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Customize</span>
                      <button onClick={() => resetCustom(themeId)} className="text-[11px] text-ink-soft hover:text-ink">
                        Reset
                      </button>
                    </div>
                    <div className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1" style={{ background: "var(--glass-fill-strong)" }}>
                      <Row label="Accent">
                        <Color value={c.accent ?? readVar("--accent")} onChange={(v) => set({ accent: v })} />
                      </Row>
                      <Row label="Glass blur">
                        <Slider value={c.blur ?? readPx("--glass-blur", 18)} min={0} max={30} step={1} onChange={(v) => set({ blur: v })} />
                      </Row>
                      <Row label="Reduce transparency">
                        <Check checked={!!c.reduceTransparency} onChange={(b) => set({ reduceTransparency: b })} />
                      </Row>
                      <Row label="Reduce motion">
                        <Check checked={!!c.reduceMotion} onChange={(b) => set({ reduceMotion: b })} />
                      </Row>

                      <button
                        onClick={() => setAdvanced((a) => !a)}
                        className="mt-1 flex w-full items-center gap-1 py-1 text-[11px] text-ink-soft hover:text-ink"
                      >
                        <span className="inline-block w-3 text-center">{advanced ? "▾" : "▸"}</span>
                        Advanced
                      </button>
                      {advanced && (
                        <div className="border-t border-[var(--glass-stroke)] pt-1">
                          <Row label="Accent 2">
                            <Color value={c.accent2 ?? readVar("--accent-2")} onChange={(v) => set({ accent2: v })} />
                          </Row>
                          <Row label="Text">
                            <Color value={c.ink ?? readVar("--text-primary")} onChange={(v) => set({ ink: v })} />
                          </Row>
                          {hasFx && (
                            <>
                              <Row label="Motion">
                                <Slider value={c.motion ?? theme!.fx.intensity} onChange={(v) => set({ motion: v })} />
                              </Row>
                              <Row label="Density">
                                <Slider value={c.density ?? theme!.fx.density} onChange={(v) => set({ density: v })} />
                              </Row>
                              <Row label="Speed">
                                <Slider value={c.speed ?? theme!.fx.speed} onChange={(v) => set({ speed: v })} />
                              </Row>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mb-1 mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
                      Interaction <span className="font-normal normal-case text-ink-soft/50">· all themes</span>
                    </div>
                    <div className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1" style={{ background: "var(--glass-fill-strong)" }}>
                      <Row label="Cursor follow">
                        <Check checked={cursorFx} onChange={setCursorFx} />
                      </Row>
                      <Row label="Click effects">
                        <Check checked={clickFx} onChange={setClickFx} />
                      </Row>
                    </div>

                    <div className="mb-1 mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Presets</div>
                    <div className="flex items-center gap-2">
                      <input
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && savePreset()}
                        placeholder="Save current look as…"
                        className="min-w-0 flex-1 rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-soft/60"
                        style={{ background: "var(--glass-fill-strong)" }}
                      />
                      <button
                        onClick={savePreset}
                        className="rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1.5 text-[12px] text-ink"
                        style={{ background: "var(--glass-fill-strong)" }}
                      >
                        Save
                      </button>
                    </div>

                    {forks.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {forks.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center gap-2 rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5"
                            style={{ background: "var(--glass-fill-strong)" }}
                          >
                            <span className="h-5 w-5 shrink-0 rounded-md" style={{ background: THEME_MAP[f.from]?.swatch }} />
                            <button onClick={() => applyFork(f)} className="min-w-0 flex-1 truncate text-left text-[12px] text-ink">
                              {f.name}
                            </button>
                            <button onClick={() => deleteFork(f.id)} aria-label="Delete preset" className="rounded-full px-1.5 text-[12px] text-ink-soft hover:text-ink">
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-2 flex items-center gap-2">
                      {[
                        { label: copied ? "Copied!" : "Copy", on: copyPreset },
                        { label: "Download", on: downloadPreset },
                        { label: "Import", on: () => fileRef?.click() },
                      ].map((b) => (
                        <button
                          key={b.label}
                          onClick={b.on}
                          className="flex-1 rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[12px] text-ink"
                          style={{ background: "var(--glass-fill-strong)" }}
                        >
                          {b.label}
                        </button>
                      ))}
                      <input
                        ref={(el) => {
                          fileRef = el;
                        }}
                        type="file"
                        accept="application/json"
                        className="hidden"
                        onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])}
                      />
                    </div>

                    <p className="mt-2 px-1 text-[10px] text-ink-soft/60">Themes &amp; presets save locally, per-theme.</p>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
