/** Colour variants of a preset.
 *
 *  Six shipped themes were the same recipe as another with a different hue — identical fx.shader,
 *  different palette. Carrying both was the strongest argument for a builder rather than against
 *  one, so they now live here as one-click recolours of the theme they duplicated. Nothing was
 *  lost: applying a variant reproduces the removed theme exactly, and it's a normal starting point
 *  for further editing.
 *
 *  `wasThemeId` also drives migration — anyone sitting on a removed id lands on the kept base with
 *  this palette applied, so their app looks the same after the upgrade.
 */

import type { TokenMap } from "./tokens";

export type ThemeVariant = {
  id: string;
  name: string;
  base: string; // preset it recolours
  wasThemeId?: string; // the removed theme id this reproduces
  swatch: string;
  tokens: TokenMap;
};

export const VARIANTS: ThemeVariant[] = [
  {
    id: "var:crimson",
    name: "Crimson",
    base: "space",
    wasThemeId: "crimson",
    swatch: "radial-gradient(circle at 30% 30%,#7a0f33,#2a0717 60%,#050103)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 90% at 30% 0%, #7a0f33 0%, #2a0717 45%, transparent 60%), linear-gradient(160deg, #14040b 0%, #0a0207 60%, #050103 100%)",
      "--accent": "#ff4d6d",
      "--accent-2": "#ff9e5c",
      "--accent-soft": "rgba(255, 77, 109, 0.18)",
      "--blob-a": "rgba(255, 77, 109, 0.3)",
      "--blob-b": "rgba(150, 20, 60, 0.3)",
      "--text-primary": "#ffe6ec",
      "--text-secondary": "#e0a9b8",
      "--muted": "#e0a9b8",
      "--glass-fill": "rgba(90, 20, 45, 0.3)",
      "--glass-fill-strong": "rgba(110, 26, 56, 0.44)",
      "--glass-stroke": "rgba(255, 90, 130, 0.26)",
      "--bubble-user": "linear-gradient(160deg, rgba(255, 77, 109, 0.95), rgba(255, 158, 92, 0.9))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(255, 255, 255, 0.06)",
      "--code-ink": "#ffe6ec",
    },
  },
  {
    id: "var:cyber",
    name: "Cyberdeck",
    base: "synthwave",
    wasThemeId: "cyber",
    swatch: "linear-gradient(160deg,#061a26,#0a3a52,#1ce6ff)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 80% at 50% 100%, #0a3a52 0%, transparent 50%), radial-gradient(100% 80% at 50% 0%, #04121a 0%, transparent 55%), linear-gradient(180deg, #061a26 0%, #04121a 55%, #02070d 100%)",
      "--accent": "#1ce6ff",
      "--accent-2": "#ff4dd2",
      "--accent-soft": "rgba(28, 230, 255, 0.18)",
      "--blob-a": "rgba(28, 230, 255, 0.26)",
      "--blob-b": "rgba(255, 77, 210, 0.22)",
      "--text-primary": "#e6fbff",
      "--text-secondary": "#93cfe0",
      "--muted": "#93cfe0",
      "--glass-fill": "rgba(10, 50, 70, 0.3)",
      "--glass-fill-strong": "rgba(12, 66, 92, 0.44)",
      "--glass-stroke": "rgba(40, 220, 255, 0.26)",
      "--bubble-user": "linear-gradient(160deg, rgba(28, 230, 255, 0.95), rgba(255, 77, 210, 0.85))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(0, 25, 40, 0.55)",
      "--code-ink": "#e6fbff",
    },
  },
  {
    id: "var:lagoon",
    name: "Lagoon",
    base: "ocean",
    wasThemeId: "lagoon",
    swatch: "linear-gradient(160deg,#02231f,#0a6b5a,#2fe0c0)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 90% at 30% 0%, #0a6b5a 0%, #033b34 45%, transparent 60%), linear-gradient(180deg, #02231f 0%, #011a17 60%, #00110f 100%)",
      "--accent": "#2fe0c0",
      "--accent-2": "#36b0ff",
      "--accent-soft": "rgba(47, 224, 192, 0.18)",
      "--blob-a": "rgba(47, 224, 192, 0.26)",
      "--blob-b": "rgba(20, 120, 160, 0.26)",
      "--text-primary": "#dffff5",
      "--text-secondary": "#9fd8c9",
      "--muted": "#9fd8c9",
      "--glass-fill": "rgba(10, 70, 60, 0.3)",
      "--glass-fill-strong": "rgba(12, 86, 74, 0.44)",
      "--glass-stroke": "rgba(47, 224, 192, 0.24)",
      "--bubble-user": "linear-gradient(160deg, rgba(47, 224, 192, 0.95), rgba(54, 176, 255, 0.9))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(0, 25, 20, 0.55)",
      "--code-ink": "#dffff5",
    },
  },
  {
    id: "var:nebula",
    name: "Nebula",
    base: "aurora",
    wasThemeId: "nebula",
    swatch: "radial-gradient(circle at 25% 25%,#5b1d9e,#1a0b3e 60%,#050109)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 90% at 25% 0%, #5b1d9e 0%, #1a0b3e 45%, transparent 60%), radial-gradient(120% 120% at 100% 100%, #7d1fb0 0%, transparent 45%), linear-gradient(160deg, #14072b 0%, #0a0418 60%, #050109 100%)",
      "--accent": "#c14bff",
      "--accent-2": "#41d6ff",
      "--accent-soft": "rgba(193, 75, 255, 0.18)",
      "--blob-a": "rgba(193, 75, 255, 0.3)",
      "--blob-b": "rgba(65, 120, 255, 0.28)",
      "--text-primary": "#f3e9ff",
      "--text-secondary": "#c0a9e0",
      "--muted": "#c0a9e0",
      "--glass-fill": "rgba(60, 26, 96, 0.3)",
      "--glass-fill-strong": "rgba(78, 34, 122, 0.44)",
      "--glass-stroke": "rgba(190, 120, 255, 0.28)",
      "--bubble-user": "linear-gradient(160deg, rgba(193, 75, 255, 0.95), rgba(65, 214, 255, 0.85))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(255, 255, 255, 0.06)",
      "--code-ink": "#f3e9ff",
    },
  },
  {
    id: "var:ember",
    name: "Ember",
    base: "sunset",
    wasThemeId: "ember",
    swatch: "linear-gradient(160deg,#1c0805,#a8240a,#ff6a2c)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 90% at 30% 100%, #a8240a 0%, transparent 50%), radial-gradient(120% 100% at 80% 0%, #5a1206 0%, transparent 50%), linear-gradient(160deg, #1c0805 0%, #120402 60%, #070100 100%)",
      "--accent": "#ff6a2c",
      "--accent-2": "#ffc34d",
      "--accent-soft": "rgba(255, 106, 44, 0.18)",
      "--blob-a": "rgba(255, 106, 44, 0.3)",
      "--blob-b": "rgba(168, 36, 10, 0.3)",
      "--text-primary": "#ffeede",
      "--text-secondary": "#e0b59c",
      "--muted": "#e0b59c",
      "--glass-fill": "rgba(90, 30, 14, 0.3)",
      "--glass-fill-strong": "rgba(120, 42, 18, 0.44)",
      "--glass-stroke": "rgba(255, 140, 70, 0.26)",
      "--bubble-user": "linear-gradient(160deg, rgba(255, 106, 44, 0.95), rgba(255, 195, 77, 0.9))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(30, 8, 2, 0.55)",
      "--code-ink": "#ffeede",
    },
  },
  {
    id: "var:forge",
    name: "Forge",
    base: "lava",
    wasThemeId: "forge",
    swatch: "linear-gradient(160deg,#160d02,#7a4a05,#ffae42)",
    tokens: {
      "--bg-base":
        "radial-gradient(120% 90% at 50% 100%, #7a4a05 0%, transparent 50%), linear-gradient(160deg, #160d02 0%, #0e0701 60%, #060300 100%)",
      "--accent": "#ffae42",
      "--accent-2": "#ff7b29",
      "--accent-soft": "rgba(255, 174, 66, 0.18)",
      "--blob-a": "rgba(255, 174, 66, 0.3)",
      "--blob-b": "rgba(168, 97, 10, 0.3)",
      "--text-primary": "#fff0dd",
      "--text-secondary": "#e0bd95",
      "--muted": "#e0bd95",
      "--glass-fill": "rgba(100, 64, 14, 0.3)",
      "--glass-fill-strong": "rgba(124, 80, 20, 0.44)",
      "--glass-stroke": "rgba(255, 174, 66, 0.26)",
      "--bubble-user": "linear-gradient(160deg, rgba(255, 174, 66, 0.95), rgba(255, 123, 41, 0.9))",
      "--bubble-ai": "rgba(255, 255, 255, 0.06)",
      "--code-surface": "rgba(22, 13, 0, 0.55)",
      "--code-ink": "#fff0dd",
    },
  },
];

export const VARIANTS_FOR: Record<string, ThemeVariant[]> = VARIANTS.reduce(
  (acc, v) => {
    (acc[v.base] ||= []).push(v);
    return acc;
  },
  {} as Record<string, ThemeVariant[]>,
);

/** Map a removed theme id onto the variant that reproduces it. */
export const RETIRED_THEMES: Record<string, ThemeVariant> = VARIANTS.reduce(
  (acc, v) => {
    if (v.wasThemeId) acc[v.wasThemeId] = v;
    return acc;
  },
  {} as Record<string, ThemeVariant>,
);
