import type { Customization } from "@/store/theme";

import { withAlpha } from "./color";
import { TOKEN_NAMES, type TokenMap } from "./tokens";
import { DEFAULT_THEME, type FxDefaults, THEME_MAP } from "./themes";

/** Collapse a Customization down to the raw CSS vars to set.
 *
 *  `tokens` is the builder's output. The older flat fields (accent/ink/bg/blur) predate it and are
 *  still present in persisted state, so they're folded in here — tokens win where both exist. */
export function tokensFor(custom: Customization): TokenMap {
  const t: TokenMap = { ...(custom.tokens ?? {}) };
  const fill = (k: string, v?: string | null) => {
    if (v && !t[k]) t[k] = v;
  };
  fill("--accent", custom.accent);
  fill("--accent-2", custom.accent2);
  fill("--text-primary", custom.ink);
  fill("--bg-base", custom.bg);
  fill("--glass-blur", custom.blur != null ? `${custom.blur}px` : null);
  // An accent with no explicit tint still needs one, or hovers keep the old theme's colour.
  if (t["--accent"] && !t["--accent-soft"]) t["--accent-soft"] = withAlpha(t["--accent"], 0.16);
  return t;
}

/** The effect config actually in force: the theme's defaults with any per-theme override on top. */
export function effectiveFx(themeId: string, custom: Customization = {}): FxDefaults {
  const base = THEME_MAP[themeId]?.fx ?? { kind: "none", intensity: 0, density: 0, speed: 0 };
  const fx: FxDefaults = { ...base, ...(custom.fx ?? {}) };
  // The legacy sliders map onto the same three numbers.
  if (custom.motion != null) fx.intensity = custom.motion;
  if (custom.density != null) fx.density = custom.density;
  if (custom.speed != null) fx.speed = custom.speed;
  if (custom.reduceMotion) fx.intensity = 0;
  return fx;
}

/** Accessibility preferences, which are app-wide rather than per-theme (see store/prefs.ts). */
export type A11y = { reduceMotion?: boolean; reduceTransparency?: boolean };

/** Apply a theme (data-theme + color-scheme) plus any user overrides as inline CSS vars. */
export function applyTheme(themeId: string, custom: Customization = {}, a11y: A11y = {}): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolvedId = THEME_MAP[themeId] ? themeId : DEFAULT_THEME; // removed/unknown → default
  const theme = THEME_MAP[resolvedId];

  root.setAttribute("data-theme", resolvedId);
  if (theme) root.style.colorScheme = theme.base;

  // Set what's overridden and CLEAR what isn't. Without the clear, removing an override in the
  // builder would leave the old inline value stuck on :root and "reset" would do nothing.
  const tokens = tokensFor(custom);
  for (const name of TOKEN_NAMES) {
    const v = tokens[name];
    if (v) root.style.setProperty(name, v);
    else root.style.removeProperty(name);
  }

  // Global accessibility wins over anything the theme asks for.
  const fx = effectiveFx(resolvedId, custom);
  const intensity = a11y.reduceMotion ? 0 : fx.intensity;
  root.style.setProperty("--fx-intensity", String(intensity));
  root.dataset.motion = intensity > 0 ? "on" : "off";
  root.dataset.reduceTransparency = a11y.reduceTransparency || custom.reduceTransparency ? "on" : "off";

  // When a moving background is active, the chrome drops its live blur (see globals.css) so the
  // backdrop-filter never re-composites the animation — which is what caused the flicker.
  const animatedKinds = ["stars", "synthwave", "ocean", "matrix", "petals", "shader"];
  root.dataset.animatedBg = intensity > 0 && animatedKinds.includes(fx.kind) ? "on" : "off";
}
