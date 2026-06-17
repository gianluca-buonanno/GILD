/** Theme registry. Token VALUES live in globals.css (`:root[data-theme="<id>"]`) so switching is
 *  flash-free; this file holds the metadata, preview swatch, and animated-background config. */

export type ThemeBase = "light" | "dark";
export type FxKind = "blobs" | "stars" | "synthwave" | "ocean" | "scanlines" | "matrix" | "petals" | "none";

export type FxDefaults = {
  kind: FxKind;
  intensity: number; // 0..1 master opacity/strength of the background effect
  density: number; // 0..1 (star/bubble/particle count)
  speed: number; // 0..1 animation speed
};

export type ThemeDef = {
  id: string;
  name: string;
  group: "Aero" | "Flagship" | "Ambient" | "Dev" | "Minimal";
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
  {
    id: "aurora",
    name: "Aurora",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#0a1f2e,#1f6f5c,#7c5cff)",
    accent: "#5eead4",
    fx: { kind: "blobs", intensity: 0.8, density: 0.5, speed: 0.4 },
  },
  {
    id: "matrix",
    name: "Matrix",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#000000,#021a02,#16ff5e)",
    accent: "#22ff66",
    fx: { kind: "matrix", intensity: 0.7, density: 0.6, speed: 0.5 },
  },
  {
    id: "sakura",
    name: "Sakura",
    group: "Ambient",
    base: "light",
    swatch: "linear-gradient(160deg,#fff0f5,#ffd1e3,#ff9ec4)",
    accent: "#e8639b",
    fx: { kind: "petals", intensity: 0.85, density: 0.5, speed: 0.4 },
  },
  {
    id: "sunset",
    name: "Sunset",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#2a1245,#b5306b,#ff8a5c)",
    accent: "#ff8a5c",
    fx: { kind: "blobs", intensity: 0.8, density: 0.5, speed: 0.4 },
  },
  {
    id: "nord",
    name: "Nord",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#2e3440,#3b4252,#88c0d0)",
    accent: "#88c0d0",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "dracula",
    name: "Dracula",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#282a36,#44475a,#bd93f9)",
    accent: "#bd93f9",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "gruvbox",
    name: "Gruvbox",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#282828,#3c3836,#fabd2f)",
    accent: "#fabd2f",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "solarized",
    name: "Solarized",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#002b36,#073642,#268bd2)",
    accent: "#268bd2",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
];

export const THEME_MAP: Record<string, ThemeDef> = Object.fromEntries(THEMES.map((t) => [t.id, t]));
export const DEFAULT_THEME = "aqua";
export const themeBase = (id: string): ThemeBase => THEME_MAP[id]?.base ?? "light";
