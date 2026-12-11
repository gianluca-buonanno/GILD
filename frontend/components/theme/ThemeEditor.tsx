"use client";

import { type ReactNode, useEffect, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { Close, Plus, Refresh } from "@/components/icons";
import { hexFor, isGradient } from "@/lib/theme/color";
import { FX_KINDS, SHADER_NAMES, THEME_GROUPS, THEME_MAP } from "@/lib/theme/themes";
import {
  FONT_STACKS,
  type SimpleSpec,
  TOKENS,
  type TokenMap,
  readTokens,
  resolveTokens,
} from "@/lib/theme/tokens";
import { VARIANTS_FOR } from "@/lib/theme/variants";
import { type Customization, useTheme } from "@/store/theme";

import { ContrastReport } from "./ContrastReport";
import { ThemePreview } from "./ThemePreview";

const GROUP_ORDER = ["Core", "Surfaces", "Text", "Status", "Chat", "Effects", "Type"] as const;

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5" title={hint}>
      <span className="min-w-0 truncate text-[12px] text-ink-soft">{label}</span>
      <span className="flex shrink-0 items-center gap-1.5">{children}</span>
    </label>
  );
}

function Slider({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.05,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-1.5 w-32 cursor-pointer accent-[var(--accent)]"
    />
  );
}

/** Colour control that degrades to a text field for gradients, which <input type="color"> can't
 *  represent — several themes use a multi-stop gradient for --bg-base and --bubble-user. */
function ColorField({
  value,
  onChange,
  allowGradient,
}: {
  value: string;
  onChange: (v: string) => void;
  allowGradient?: boolean;
}) {
  const gradient = isGradient(value);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);

  if (allowGradient && gradient) {
    return (
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onChange(text)}
        onKeyDown={(e) => e.key === "Enter" && onChange(text)}
        spellCheck={false}
        className="w-44 rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[11px] text-ink outline-none"
        style={{ background: "var(--glass-fill-strong)" }}
        title="CSS gradient — edit as text"
      />
    );
  }
  return (
    <>
      <input
        type="color"
        value={hexFor(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-9 cursor-pointer rounded-md border border-[var(--glass-stroke)] bg-transparent p-0.5"
      />
      {allowGradient && (
        <button
          onClick={() => onChange("linear-gradient(160deg, #222 0%, #111 100%)")}
          title="Switch to a gradient"
          className="rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[10px] text-ink-soft hover:text-ink"
        >
          grad
        </button>
      )}
    </>
  );
}

/**
 * The built-in theme builder.
 *
 * A custom theme is "a preset + inline CSS-var overrides" — token values ship in globals.css and
 * can't be written from the app, so the builder edits the override layer instead. The running app
 * IS the preview: every change applies immediately, and Cancel restores the snapshot taken on open.
 */
/**
 * The theme editor, inline in Settings → Theme.
 *
 * A custom theme is "a preset + inline CSS-var overrides": token values ship in globals.css and
 * can't be written from the app, so the editor edits the override layer. Changes apply to the
 * running app immediately — including this page — and <ThemePreview/> supplies the chat chrome
 * Settings itself doesn't contain, so you're always judging against real components rather than a
 * mock that could drift.
 */
export function ThemeEditor() {
  const themeId = useTheme((s) => s.themeId);
  const setTheme = useTheme((s) => s.setTheme);
  const customs = useTheme((s) => s.customs);
  const replaceCustom = useTheme((s) => s.replaceCustom);
  const resetCustom = useTheme((s) => s.resetCustom);
  const forks = useTheme((s) => s.forks);
  const saveFork = useTheme((s) => s.saveFork);
  const deleteFork = useTheme((s) => s.deleteFork);

  const [tab, setTab] = useState<"simple" | "advanced" | "effects">("simple");
  const [name, setName] = useState("");
  const [inherited, setInherited] = useState<TokenMap>({});

  const custom: Customization = customs[themeId] ?? {};
  const simple: SimpleSpec = custom.simple ?? {};
  const advanced: TokenMap = custom.advanced ?? {};

  // Read the base palette AFTER the theme has been applied to the document.
  useEffect(() => {
    const id = window.setTimeout(() => setInherited(readTokens()), 60);
    return () => window.clearTimeout(id);
  }, [themeId]);

  const commit = (next: Partial<Customization>, nextSimple = simple, nextAdvanced = advanced) => {
    replaceCustom(themeId, {
      ...custom,
      ...next,
      simple: nextSimple,
      advanced: nextAdvanced,
      tokens: resolveTokens(nextSimple, nextAdvanced, inherited),
    });
  };
  const setSimple = (patch: Partial<SimpleSpec>) => commit({}, { ...simple, ...patch }, advanced);
  const setToken = (n: string, value: string) => commit({}, simple, { ...advanced, [n]: value });
  const clearToken = (n: string) => {
    const next = { ...advanced };
    delete next[n];
    commit({}, simple, next);
  };
  const setFx = (patch: Partial<NonNullable<Customization["fx"]>>) =>
    commit({ fx: { ...(custom.fx ?? {}), ...patch } });

  const save = () => {
    const n = name.trim();
    if (!n) return;
    saveFork({ id: `custom:${Date.now().toString(36)}`, name: n, from: themeId, custom });
    setName("");
  };
  const applyFork = (f: { from: string; custom: Customization }) => {
    setTheme(f.from);
    replaceCustom(f.from, f.custom);
  };
  const applyVariant = (v: { base: string; tokens: TokenMap }) => {
    setTheme(v.base);
    replaceCustom(v.base, { ...(customs[v.base] ?? {}), tokens: { ...v.tokens } });
  };

  const effFx = {
    ...(THEME_MAP[themeId]?.fx ?? { kind: "none" as const, intensity: 0, density: 0, speed: 0 }),
    ...(custom.fx ?? {}),
  };
  const variants = VARIANTS_FOR[themeId] ?? [];
  const dirty = Object.keys(custom.tokens ?? {}).length > 0 || !!custom.fx;

  return (
    <div className="space-y-4">
      <section className="space-y-1.5">
        <div className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Themes</div>
        {forks.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {forks.map((f) => (
              <span
                key={f.id}
                className="flex items-center gap-1 rounded-full border border-[var(--glass-stroke)] py-1 pl-1 pr-1.5 text-[11.5px]"
                style={{ background: "var(--glass-fill-strong)" }}
              >
                <span
                  className="h-4 w-4 rounded-full"
                  style={{ background: f.custom.tokens?.["--accent"] ?? THEME_MAP[f.from]?.swatch }}
                />
                <button onClick={() => applyFork(f)} className="max-w-[140px] truncate text-ink">
                  {f.name}
                </button>
                <button
                  onClick={() => deleteFork(f.id)}
                  aria-label={`Delete ${f.name}`}
                  className="text-ink-soft hover:text-[var(--danger)]"
                >
                  <Close size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {THEME_GROUPS.map((g) => (
          <div key={`${g.section}-${g.label}`} className="mb-1.5">
            <div className="mb-1 px-0.5 text-[10px] font-medium uppercase tracking-wider text-ink-soft/55">
              {g.label}
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {g.ids
                .map((id) => THEME_MAP[id])
                .filter(Boolean)
                .map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTheme(t.id)}
                    className="flex items-center gap-1.5 rounded-lg border p-1.5 text-left"
                    style={{
                      borderColor: t.id === themeId ? "var(--accent)" : "var(--glass-stroke)",
                      background: "var(--glass-fill-strong)",
                    }}
                  >
                    <span
                      className="h-6 w-6 shrink-0 rounded-md"
                      style={{ background: t.swatch, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.15)" }}
                    />
                    <span className="min-w-0 truncate text-[11.5px] text-ink">{t.name}</span>
                  </button>
                ))}
            </div>
          </div>
        ))}
      </section>

      <ThemePreview />

      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold text-ink">{THEME_MAP[themeId]?.name ?? "Theme"}</span>
        {dirty && (
          <span
            className="rounded-full px-1.5 py-0.5 text-[10px]"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            edited
          </span>
        )}
        <span className="flex-1" />
        <div
          className="inline-flex rounded-full border border-[var(--glass-stroke)] p-0.5"
          role="tablist"
          aria-label="Editor section"
        >
          {(["simple", "advanced", "effects"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className="rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize"
              style={
                tab === t
                  ? { background: "var(--accent-soft)", color: "var(--accent)" }
                  : { color: "var(--text-secondary)" }
              }
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === "simple" && (
        <div className="space-y-3">
          {variants.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-soft/55">
                Variants of this theme
              </div>
              <div className="flex flex-wrap gap-1.5">
                {variants.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => applyVariant(v)}
                    className="flex items-center gap-1.5 rounded-full border border-[var(--glass-stroke)] py-1 pl-1 pr-2.5 text-[11.5px] text-ink hover:bg-[var(--accent-soft)]"
                    title={`Recolour this theme as ${v.name}`}
                  >
                    <span className="h-4 w-4 rounded-full" style={{ background: v.swatch }} />
                    {v.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div
            className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1"
            style={{ background: "var(--glass-fill-strong)" }}
          >
            <Row label="Accent">
              <ColorField
                value={simple.accent ?? inherited["--accent"] ?? "#888888"}
                onChange={(v) => setSimple({ accent: v })}
              />
            </Row>
            <Row label="Accent 2" hint="Used in gradients and wallpaper colours">
              <ColorField
                value={simple.accent2 ?? inherited["--accent-2"] ?? "#888888"}
                onChange={(v) => setSimple({ accent2: v })}
              />
            </Row>
            <Row label="Background" hint="A colour, or any CSS gradient">
              <ColorField
                allowGradient
                value={simple.bg ?? inherited["--bg-base"] ?? "#101418"}
                onChange={(v) => setSimple({ bg: v })}
              />
            </Row>
            <Row label="Text">
              <ColorField
                value={simple.ink ?? inherited["--text-primary"] ?? "#eeeeee"}
                onChange={(v) => setSimple({ ink: v })}
              />
            </Row>
            <Row label="Glass" hint="0.5 keeps this theme's own frosting; higher is more opaque">
              <Slider value={simple.glass ?? 0.5} min={0} max={1} step={0.05} onChange={(v) => setSimple({ glass: v })} />
            </Row>
            <Row label="Blur">
              <Slider
                value={simple.blurPx ?? parseFloat(inherited["--glass-blur"] ?? "18") ?? 18}
                min={0}
                max={36}
                step={1}
                onChange={(v) => setSimple({ blurPx: v })}
              />
            </Row>
            <Row label="Font">
              <select
                aria-label="Font"
                value={simple.font ?? ""}
                onChange={(e) => setSimple({ font: e.target.value || undefined })}
                className="w-44 rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[11px] text-ink outline-none"
                style={{ background: "var(--glass-fill-strong)" }}
              >
                <option value="">Theme default</option>
                {FONT_STACKS.map((f) => (
                  <option key={f.label} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </Row>
          </div>
          <ContrastReport />
        </div>
      )}

      {tab === "advanced" && (
        <div className="space-y-3">
          <p className="text-[11px] leading-snug text-ink-soft/70">
            Every token this theme defines. Values are inherited from the preset or derived from Simple; editing one
            pins it.
          </p>
          {GROUP_ORDER.map((group) => {
            const rows = TOKENS.filter((t) => t.group === group);
            if (rows.length === 0) return null;
            return (
              <div key={group}>
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-soft/55">{group}</div>
                <div
                  className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1"
                  style={{ background: "var(--glass-fill-strong)" }}
                >
                  {rows.map((t) => {
                    const pinned = t.name in advanced;
                    const effective = custom.tokens?.[t.name] ?? inherited[t.name] ?? "";
                    return (
                      <Row key={t.name} label={t.label} hint={`${t.name}${t.hint ? ` — ${t.hint}` : ""}`}>
                        {pinned && (
                          <button
                            onClick={() => clearToken(t.name)}
                            title="Reset to inherited"
                            className="rounded-md px-1 text-ink-soft hover:text-ink"
                          >
                            <Refresh size={11} />
                          </button>
                        )}
                        {t.kind === "length" ? (
                          <input
                            value={effective}
                            onChange={(e) => setToken(t.name, e.target.value)}
                            className="w-20 rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[11px] text-ink outline-none"
                            style={{ background: "var(--glass-fill)" }}
                          />
                        ) : (
                          <ColorField
                            allowGradient={t.kind === "raw"}
                            value={effective}
                            onChange={(v) => setToken(t.name, v)}
                          />
                        )}
                      </Row>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "effects" && (
        <div
          className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1"
          style={{ background: "var(--glass-fill-strong)" }}
        >
          <Row label="Wallpaper" hint="None is a first-class choice — a completely still theme">
            <select
              aria-label="Effect kind"
              value={effFx.kind}
              onChange={(e) => setFx({ kind: e.target.value as typeof effFx.kind })}
              className="w-36 rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[11px] text-ink outline-none"
              style={{ background: "var(--glass-fill-strong)" }}
            >
              {FX_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </Row>
          {effFx.kind === "shader" && (
            <Row label="Shader">
              <select
                aria-label="Shader"
                value={effFx.shader ?? SHADER_NAMES[0]}
                onChange={(e) => setFx({ shader: e.target.value as typeof effFx.shader })}
                className="w-36 rounded-md border border-[var(--glass-stroke)] px-1.5 py-1 text-[11px] text-ink outline-none"
                style={{ background: "var(--glass-fill-strong)" }}
              >
                {SHADER_NAMES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Row label="Intensity">
            <Slider value={effFx.intensity} onChange={(v) => setFx({ intensity: v })} />
          </Row>
          <Row label="Density">
            <Slider value={effFx.density} onChange={(v) => setFx({ density: v })} />
          </Row>
          <Row label="Speed">
            <Slider value={effFx.speed} onChange={(v) => setFx({ speed: v })} />
          </Row>
          <p className="py-2 text-[11px] leading-snug text-ink-soft/70">
            Reduce motion and reduce transparency moved to Settings &rarr; Accessibility, so they apply to every theme
            instead of being lost when you switch.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
          placeholder="Name this theme…"
          className="min-w-0 flex-1 rounded-lg border border-[var(--glass-stroke)] px-2 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-soft/60"
          style={{ background: "var(--glass-fill-strong)" }}
        />
        <GlassButton
          onClick={() => resetCustom(themeId)}
          disabled={!dirty}
          className="h-8 px-2.5 text-[12px]"
          title="Discard edits to this preset"
        >
          Reset
        </GlassButton>
        <GlassButton accent onClick={save} disabled={!name.trim()} className="h-8 gap-1.5 px-3 text-[12px]">
          <Plus size={13} /> Save theme
        </GlassButton>
      </div>
    </div>
  );
}
