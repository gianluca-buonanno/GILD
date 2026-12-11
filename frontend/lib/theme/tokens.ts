/** The theme token surface.
 *
 *  Token VALUES ship in globals.css under `:root[data-theme="<id>"]`, which a user-built theme can
 *  never write to. So a custom theme is expressed as **a base theme id + inline CSS-var
 *  overrides**, and the builder reads a preset's live values out of the DOM (`readTokens`) rather
 *  than duplicating every palette in TypeScript.
 */

import { mix, scaleAlpha, withAlpha } from "./color";

export type TokenKind = "color" | "length" | "raw";
export type TokenGroup = "Core" | "Surfaces" | "Text" | "Status" | "Chat" | "Effects" | "Type";

export type TokenDef = {
  name: string; // the CSS custom property, e.g. "--accent"
  label: string;
  group: TokenGroup;
  kind: TokenKind;
  hint?: string;
};

/** Every token a theme defines. Order drives the Advanced list. */
export const TOKENS: TokenDef[] = [
  { name: "--bg-base", label: "Background", group: "Core", kind: "raw", hint: "Colour or gradient behind everything" },
  { name: "--accent", label: "Accent", group: "Core", kind: "color" },
  { name: "--accent-2", label: "Accent 2", group: "Core", kind: "color", hint: "Secondary accent, used in gradients" },
  { name: "--accent-soft", label: "Accent tint", group: "Core", kind: "color", hint: "Translucent accent for hovers/pills" },

  { name: "--glass-fill", label: "Glass fill", group: "Surfaces", kind: "color" },
  { name: "--glass-fill-strong", label: "Glass fill (strong)", group: "Surfaces", kind: "color" },
  { name: "--glass-stroke", label: "Glass edge", group: "Surfaces", kind: "color" },
  { name: "--glass-blur", label: "Glass blur", group: "Surfaces", kind: "length" },
  { name: "--gloss-top", label: "Gloss highlight", group: "Surfaces", kind: "color" },
  { name: "--shadow-soft", label: "Soft shadow", group: "Surfaces", kind: "raw" },

  { name: "--text-primary", label: "Text", group: "Text", kind: "color" },
  { name: "--text-secondary", label: "Text (muted)", group: "Text", kind: "color" },
  { name: "--muted", label: "Muted", group: "Text", kind: "color" },
  { name: "--code-surface", label: "Code background", group: "Text", kind: "color" },
  { name: "--code-ink", label: "Code text", group: "Text", kind: "color" },

  { name: "--ok", label: "Success", group: "Status", kind: "color" },
  { name: "--ok-soft", label: "Success tint", group: "Status", kind: "color" },
  { name: "--warn", label: "Warning", group: "Status", kind: "color" },
  { name: "--warn-soft", label: "Warning tint", group: "Status", kind: "color" },
  { name: "--info", label: "Info", group: "Status", kind: "color" },
  { name: "--info-soft", label: "Info tint", group: "Status", kind: "color" },
  { name: "--danger", label: "Danger", group: "Status", kind: "color" },
  { name: "--danger-soft", label: "Danger tint", group: "Status", kind: "color" },

  { name: "--bubble-user", label: "Your bubble", group: "Chat", kind: "raw" },
  { name: "--bubble-user-text", label: "Your bubble text", group: "Chat", kind: "color" },
  { name: "--bubble-ai", label: "Reply bubble", group: "Chat", kind: "color" },
  { name: "--bubble-ai-stroke", label: "Reply bubble edge", group: "Chat", kind: "color" },

  { name: "--blob-a", label: "Wallpaper colour A", group: "Effects", kind: "color" },
  { name: "--blob-b", label: "Wallpaper colour B", group: "Effects", kind: "color" },

  { name: "--font-sans", label: "Font", group: "Type", kind: "raw" },
];

export const TOKEN_NAMES = TOKENS.map((t) => t.name);
export type TokenMap = Record<string, string>;

/** Read the CURRENT computed value of every token off :root. With the theme already applied to
 *  the document this yields the effective palette — the honest starting point for a fork. */
export function readTokens(): TokenMap {
  const out: TokenMap = {};
  if (typeof document === "undefined") return out;
  const cs = getComputedStyle(document.documentElement);
  for (const t of TOKEN_NAMES) {
    const v = cs.getPropertyValue(t).trim();
    if (v) out[t] = v;
  }
  return out;
}

// ── the Simple layer ─────────────────────────────────────────────────────────
/** The handful of choices that drive the rest. Everything here derives several raw tokens; the
 *  Advanced layer can override any individual result afterwards. */
export type SimpleSpec = {
  accent?: string;
  accent2?: string;
  bg?: string;
  ink?: string;
  /** 0..1 glass presence. 0.5 == the base theme's own alphas, so a theme keeps its character. */
  glass?: number;
  blurPx?: number;
  font?: string;
};

export const SIMPLE_KEYS: (keyof SimpleSpec)[] = ["accent", "accent2", "bg", "ink", "glass", "blurPx", "font"];

/**
 * Expand the Simple layer into raw tokens, against the inherited palette.
 *
 * Derivation is deliberately conservative — it only touches tokens that genuinely follow from the
 * choice. Status colours (ok/warn/info/danger) are NOT derived from the accent: they carry meaning
 * and a red "success" would be actively harmful, so they stay inherited unless set in Advanced.
 */
export function deriveFromSimple(simple: SimpleSpec, inherited: TokenMap): TokenMap {
  const out: TokenMap = {};
  const bg = simple.bg ?? inherited["--bg-base"] ?? "#101418";

  if (simple.accent) {
    out["--accent"] = simple.accent;
    out["--accent-soft"] = withAlpha(simple.accent, 0.16);
    out["--blob-a"] = simple.accent;
    // The user bubble reads as "the accent"; keep it a flat accent unless Advanced says otherwise.
    out["--bubble-user"] = simple.accent;
  }
  if (simple.accent2) {
    out["--accent-2"] = simple.accent2;
    out["--blob-b"] = simple.accent2;
  }
  if (simple.bg) out["--bg-base"] = simple.bg;

  if (simple.ink) {
    out["--text-primary"] = simple.ink;
    // Secondary text is the same ink pulled toward the background — that's what every shipped
    // theme does by eye, and it keeps the pair harmonious when the ink changes.
    out["--text-secondary"] = mix(simple.ink, bg, 0.38);
    out["--muted"] = mix(simple.ink, bg, 0.55);
  }

  if (simple.glass != null) {
    // 0.5 is neutral: multiply the theme's own alphas so "more glass" means more of THIS theme's
    // frosting rather than a generic white wash.
    const f = simple.glass / 0.5;
    for (const t of ["--glass-fill", "--glass-fill-strong", "--glass-stroke", "--gloss-top"]) {
      if (inherited[t]) out[t] = scaleAlpha(inherited[t], f);
    }
    if (out["--glass-fill-strong"]) out["--bubble-ai"] = out["--glass-fill-strong"];
    if (out["--glass-stroke"]) out["--bubble-ai-stroke"] = out["--glass-stroke"];
  }

  if (simple.blurPx != null) out["--glass-blur"] = `${simple.blurPx}px`;
  if (simple.font) out["--font-sans"] = simple.font;

  return out;
}

/** Which raw tokens a given Simple field is responsible for — powers the "derived from Simple"
 *  badge in Advanced, so it's clear why a value changed on its own. */
export const DERIVED_BY: Record<string, string[]> = {
  accent: ["--accent", "--accent-soft", "--blob-a", "--bubble-user"],
  accent2: ["--accent-2", "--blob-b"],
  bg: ["--bg-base"],
  ink: ["--text-primary", "--text-secondary", "--muted"],
  glass: ["--glass-fill", "--glass-fill-strong", "--glass-stroke", "--gloss-top", "--bubble-ai", "--bubble-ai-stroke"],
  blurPx: ["--glass-blur"],
  font: ["--font-sans"],
};

/** Final token overrides for a custom theme: Simple expansion first, explicit Advanced last. */
export function resolveTokens(simple: SimpleSpec, advanced: TokenMap, inherited: TokenMap): TokenMap {
  return { ...deriveFromSimple(simple, inherited), ...advanced };
}

/** Font stacks offered in the builder. All are system/local — GILD never fetches a webfont. */
export const FONT_STACKS: { label: string; value: string }[] = [
  { label: "System sans", value: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
  { label: "Humanist", value: "'Segoe UI', Candara, 'Trebuchet MS', system-ui, sans-serif" },
  { label: "Geometric", value: "'Century Gothic', 'Avenir Next', Futura, system-ui, sans-serif" },
  { label: "Serif", value: "Georgia, 'Times New Roman', 'Iowan Old Style', serif" },
  { label: "Monospace", value: "'Cascadia Code', Consolas, 'SF Mono', Menlo, monospace" },
];
