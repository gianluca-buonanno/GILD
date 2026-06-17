/** Theme registry. Token VALUES live in globals.css (`:root[data-theme="<id>"]`) so switching is
 *  flash-free; this file holds the metadata, preview swatch, and animated-background config. */

export type ThemeBase = "light" | "dark";
export type FxKind = "blobs" | "stars" | "synthwave" | "ocean" | "scanlines" | "none";

export type FxDefaults = {
  kind: FxKind;
  intensity: number; // 0..1 master opacity/strength of the background effect
  density: number; // 0..1 (star/bubble/particle count)
  speed: number; // 0..1 animation speed
};

export type ThemeDef = {
  id: string;
  name: string;
  group: "Aero" | "Flagship" | "Minimal";
  base: ThemeBase;
  swatch: string; // CSS background for the preview chip
  accent: string; // representative accent (preview only)
  fx: FxDefaults;
};

export const THEMES: ThemeDef[] = [
  {
    id: "aqua",
    name: "Aero Light",
    group: "Aero",
    base: "light",
    swatch: "linear-gradient(135deg,#8fecff,#1ec8f5,#c6f56a)",
    accent: "#06a7df",
    fx: { kind: "blobs", intensity: 0.7, density: 0.5, speed: 0.5 },
  },
  {
    id: "dark",
    name: "Aero Dark",
    group: "Aero",
    base: "dark",
    swatch: "linear-gradient(135deg,#08222e,#0a78aa,#29c2ff)",
    accent: "#29c2ff",
    fx: { kind: "blobs", intensity: 0.7, density: 0.5, speed: 0.5 },
  },
  {
    id: "space",
    name: "Deep Space",
    group: "Flagship",
    base: "dark",
    swatch: "radial-gradient(circle at 30% 30%,#3b1d6e,#0b0f2a 60%,#05060f)",
    accent: "#8b7cff",
    fx: { kind: "stars", intensity: 0.9, density: 0.6, speed: 0.5 },
  },
  {
    id: "synthwave",
    name: "Synthwave",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#2b1055,#7b2ff7,#ff2e97)",
    accent: "#ff45c7",
    fx: { kind: "synthwave", intensity: 0.85, density: 0.5, speed: 0.5 },
  },
  {
    id: "terminal",
    name: "Terminal",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#020b02,#0b2a0b,#16ff7a)",
    accent: "#34ff7a",
    fx: { kind: "scanlines", intensity: 0.6, density: 0.5, speed: 0.5 },
  },
  {
    id: "ocean",
    name: "Ocean",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#012a4a,#0466a6,#2ec5d3)",
    accent: "#27c4d6",
    fx: { kind: "ocean", intensity: 0.85, density: 0.5, speed: 0.5 },
  },
  {
    id: "blackout",
    name: "Blackout",
    group: "Minimal",
    base: "dark",
    swatch: "linear-gradient(135deg,#000000,#0a0a0a,#1c1c1c)",
    accent: "#e5e5e5",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "offwhite",
    name: "Off-White",
    group: "Minimal",
    base: "light",
    swatch: "linear-gradient(135deg,#f6f5f2,#e9e7e1,#d7d3ca)",
    accent: "#6b7280",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
];

export const THEME_MAP: Record<string, ThemeDef> = Object.fromEntries(THEMES.map((t) => [t.id, t]));
export const DEFAULT_THEME = "aqua";
export const themeBase = (id: string): ThemeBase => THEME_MAP[id]?.base ?? "light";
