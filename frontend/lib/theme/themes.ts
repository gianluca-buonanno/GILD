/** Theme registry. Token VALUES live in globals.css (`:root[data-theme="<id>"]`) so switching is
 *  flash-free; this file holds the metadata, preview swatch, and animated-background config. */

import type { ShaderName } from "./shaders";

export type ThemeBase = "light" | "dark";
export type FxKind = "blobs" | "stars" | "synthwave" | "ocean" | "matrix" | "petals" | "shader" | "none";

export type FxDefaults = {
  kind: FxKind;
  shader?: ShaderName; // which interactive shader to render when kind === "shader"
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
    fx: { kind: "shader", shader: "cosmos", intensity: 1, density: 0.6, speed: 0.5 },
  },
  {
    id: "synthwave",
    name: "Synthwave",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#2b1055,#7b2ff7,#ff2e97)",
    accent: "#ff45c7",
    fx: { kind: "shader", shader: "grid", intensity: 1, density: 0.5, speed: 0.5 },
  },
  {
    id: "ocean",
    name: "Ocean",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#012a4a,#0466a6,#2ec5d3)",
    accent: "#27c4d6",
    fx: { kind: "shader", shader: "liquid", intensity: 1, density: 0.5, speed: 0.5 },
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
    fx: { kind: "shader", shader: "aurora", intensity: 0.95, density: 0.55, speed: 0.45 },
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
    fx: { kind: "shader", shader: "plasma", intensity: 0.95, density: 0.5, speed: 0.45 },
  },
  {
    id: "nebula",
    name: "Nebula",
    group: "Flagship",
    base: "dark",
    swatch: "radial-gradient(circle at 35% 30%,#7d1fb0,#2a0b52 55%,#08030f)",
    accent: "#c14bff",
    fx: { kind: "shader", shader: "aurora", intensity: 1, density: 0.6, speed: 0.5 },
  },
  {
    id: "cyber",
    name: "Cyberdeck",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(160deg,#04121a,#0a3a52,#1ce6ff)",
    accent: "#1ce6ff",
    fx: { kind: "shader", shader: "grid", intensity: 1, density: 0.55, speed: 0.55 },
  },
  {
    id: "ember",
    name: "Ember",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#160503,#a8240a,#ff9a3c)",
    accent: "#ff6a2c",
    fx: { kind: "shader", shader: "plasma", intensity: 1, density: 0.5, speed: 0.5 },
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
  {
    id: "tokyonight",
    name: "Tokyo Night",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#1a1b26,#24283b,#7aa2f7)",
    accent: "#7aa2f7",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    group: "Dev",
    base: "dark",
    swatch: "linear-gradient(135deg,#1e1e2e,#302d41,#cba6f7)",
    accent: "#cba6f7",
    fx: { kind: "none", intensity: 0, density: 0, speed: 0 },
  },
  {
    id: "crimson",
    name: "Crimson",
    group: "Flagship",
    base: "dark",
    swatch: "radial-gradient(circle at 35% 30%,#b01346,#3a0820 55%,#0a0207)",
    accent: "#ff4d6d",
    fx: { kind: "shader", shader: "cosmos", intensity: 1, density: 0.6, speed: 0.5 },
  },
  {
    id: "mercury",
    name: "Mercury",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(135deg,#0b1016,#5b6b7e,#cfe0f0)",
    accent: "#cfe0f0",
    fx: { kind: "shader", shader: "metal", intensity: 1, density: 0.5, speed: 0.5 },
  },
  {
    id: "hive",
    name: "Hive",
    group: "Flagship",
    base: "dark",
    swatch: "linear-gradient(135deg,#1a1304,#7a5a10,#ffb627)",
    accent: "#ffb627",
    fx: { kind: "shader", shader: "hex", intensity: 1, density: 0.55, speed: 0.5 },
  },
  {
    id: "lava",
    name: "Lava",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#1a0402,#9e1f08,#ff5a1f)",
    accent: "#ff5a1f",
    fx: { kind: "shader", shader: "lava", intensity: 1, density: 0.5, speed: 0.5 },
  },
  {
    id: "forge",
    name: "Forge",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#170d02,#a8610a,#ffc24d)",
    accent: "#ffae42",
    fx: { kind: "shader", shader: "lava", intensity: 1, density: 0.5, speed: 0.45 },
  },
  {
    id: "rainfall",
    name: "Rainfall",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#0c141c,#22384a,#7fb0d8)",
    accent: "#7fb0d8",
    fx: { kind: "shader", shader: "rain", intensity: 1, density: 0.6, speed: 0.5 },
  },
  {
    id: "snowfall",
    name: "Snowfall",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#0e1622,#3a516e,#dbeeff)",
    accent: "#dbeeff",
    fx: { kind: "shader", shader: "snow", intensity: 1, density: 0.55, speed: 0.5 },
  },
  {
    id: "lagoon",
    name: "Lagoon",
    group: "Ambient",
    base: "dark",
    swatch: "linear-gradient(160deg,#03241f,#0a7a6a,#2fe0c0)",
    accent: "#2fe0c0",
    fx: { kind: "shader", shader: "liquid", intensity: 1, density: 0.5, speed: 0.5 },
  },
];

export const THEME_MAP: Record<string, ThemeDef> = Object.fromEntries(THEMES.map((t) => [t.id, t]));

/** How the Theme Studio organizes the picker: a Live (animated) section and a Static section,
 *  each split into tonal groups. Order here is the order shown. */
export const THEME_GROUPS: { section: "Live" | "Static"; label: string; ids: string[] }[] = [
  { section: "Live", label: "Cosmic", ids: ["space", "nebula", "aurora", "crimson"] },
  { section: "Live", label: "Neon", ids: ["synthwave", "cyber"] },
  { section: "Live", label: "Surface", ids: ["mercury", "hive"] },
  { section: "Live", label: "Warm", ids: ["sunset", "ember", "lava", "forge"] },
  { section: "Live", label: "Weather", ids: ["rainfall", "snowfall"] },
  { section: "Live", label: "Ambient", ids: ["ocean", "matrix", "sakura", "lagoon"] },
  { section: "Static", label: "Aero", ids: ["aqua", "dark"] },
  { section: "Static", label: "Minimal", ids: ["offwhite", "blackout"] },
  { section: "Static", label: "Developer", ids: ["nord", "dracula", "gruvbox", "solarized", "tokyonight", "catppuccin"] },
];

export const DEFAULT_THEME = "aqua";
export const themeBase = (id: string): ThemeBase => THEME_MAP[id]?.base ?? "light";
