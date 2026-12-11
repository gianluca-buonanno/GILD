/** Colour utilities for the theme builder: parse/format, alpha, mixing, and WCAG contrast.
 *
 *  Theme tokens in globals.css are a mix of #hex, rgba() and gradients, so everything here is
 *  tolerant: anything unparseable round-trips unchanged rather than turning into black.
 */

export type RGBA = { r: number; g: number; b: number; a: number };

const clamp = (n: number, lo = 0, hi = 255) => Math.max(lo, Math.min(hi, n));

/** Parse #rgb / #rrggbb / #rrggbbaa / rgb() / rgba(). Returns null for anything else
 *  (gradients, colour functions, named colours) so callers can leave those alone. */
export function parseColor(input: string): RGBA | null {
  const v = (input || "").trim();
  if (!v) return null;

  if (v.startsWith("#")) {
    let hex = v.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join("");
    if (hex.length !== 6 && hex.length !== 8) return null;
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    if (hex.split("").some((c) => !/[0-9a-fA-F]/.test(c))) return null;
    return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) / 255 : 1 };
  }

  const m = v.match(/^rgba?\(([^)]+)\)$/i);
  if (!m) return null;
  const parts = m[1].split(/[,/\s]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const num = (s: string) => (s.endsWith("%") ? (parseFloat(s) / 100) * 255 : parseFloat(s));
  const [r, g, b] = parts.slice(0, 3).map(num);
  if ([r, g, b].some((x) => Number.isNaN(x))) return null;
  const a = parts[3] != null ? (parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
  return { r: clamp(r), g: clamp(g), b: clamp(b), a: Number.isNaN(a) ? 1 : Math.max(0, Math.min(1, a)) };
}

/** True when the value is a gradient/image rather than a flat colour — those get a text input
 *  in the builder instead of a colour swatch. */
export function isGradient(value: string): boolean {
  return /gradient|url\(|image-set/i.test(value || "");
}

export const toHex = (c: RGBA): string =>
  "#" + [c.r, c.g, c.b].map((n) => Math.round(clamp(n)).toString(16).padStart(2, "0")).join("");

export const toCss = (c: RGBA): string =>
  c.a >= 1 ? toHex(c) : `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Number(c.a.toFixed(3))})`;

/** Best-effort hex for an <input type="color">, which cannot represent alpha or gradients. */
export function hexFor(value: string, fallback = "#888888"): string {
  const c = parseColor(value);
  return c ? toHex(c) : fallback;
}

export function withAlpha(value: string, alpha: number): string {
  const c = parseColor(value);
  if (!c) return value;
  return toCss({ ...c, a: Math.max(0, Math.min(1, alpha)) });
}

/** Scale a colour's existing alpha, preserving its hue — used by the single "glass" slider so a
 *  theme keeps its own character instead of every theme collapsing to the same frosting. */
export function scaleAlpha(value: string, factor: number): string {
  const c = parseColor(value);
  if (!c) return value;
  return toCss({ ...c, a: Math.max(0, Math.min(1, c.a * factor)) });
}

/** Linear blend of two colours. t=0 → a, t=1 → b. */
export function mix(a: string, b: string, t: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return a;
  const k = Math.max(0, Math.min(1, t));
  return toCss({
    r: x.r + (y.r - x.r) * k,
    g: x.g + (y.g - x.g) * k,
    b: x.b + (y.b - x.b) * k,
    a: x.a + (y.a - x.a) * k,
  });
}

// ── WCAG contrast ────────────────────────────────────────────────────────────
const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance(value: string): number | null {
  const c = parseColor(value);
  if (!c) return null;
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** Composite a possibly-translucent colour over a backdrop, so contrast is measured against what
 *  is actually seen rather than against a 6%-alpha panel fill. */
export function flatten(value: string, backdrop: string): string {
  const c = parseColor(value);
  const b = parseColor(backdrop);
  if (!c || !b) return value;
  if (c.a >= 1) return toCss(c);
  return toCss({
    r: c.r * c.a + b.r * (1 - c.a),
    g: c.g * c.a + b.g * (1 - c.a),
    b: c.b * c.a + b.b * (1 - c.a),
    a: 1,
  });
}

/** WCAG 2.1 contrast ratio (1–21), or null if either colour can't be parsed. */
export function contrastRatio(fg: string, bg: string): number | null {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  if (l1 == null || l2 == null) return null;
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

export type ContrastVerdict = { ratio: number; passesAA: boolean; passesAALarge: boolean };

export function judgeContrast(fg: string, bg: string): ContrastVerdict | null {
  const ratio = contrastRatio(fg, bg);
  if (ratio == null) return null;
  return { ratio, passesAA: ratio >= 4.5, passesAALarge: ratio >= 3 };
}
