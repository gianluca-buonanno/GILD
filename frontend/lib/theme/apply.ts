import type { Customization } from "@/store/theme";

import { DEFAULT_THEME, THEME_MAP } from "./themes";

/** Build an rgba() from a #hex (3 or 6 digit) at the given alpha. */
export function softFromColor(c: string, alpha = 0.16): string {
  const m = c.replace("#", "");
  const hex = m.length === 3 ? m.split("").map((x) => x + x).join("") : m;
  if (hex.length !== 6) return c;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Apply a theme (data-theme + color-scheme) plus any user overrides as inline CSS vars. */
export function applyTheme(themeId: string, custom: Customization = {}): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolvedId = THEME_MAP[themeId] ? themeId : DEFAULT_THEME; // removed/unknown → default
  const theme = THEME_MAP[resolvedId];

  root.setAttribute("data-theme", resolvedId);
  if (theme) root.style.colorScheme = theme.base;

  const set = (k: string, v?: string | null) =>
    v ? root.style.setProperty(k, v) : root.style.removeProperty(k);

  set("--accent", custom.accent);
  set("--accent-soft", custom.accent ? softFromColor(custom.accent, 0.16) : null);
  set("--accent-2", custom.accent2);
  set("--text-primary", custom.ink);
  set("--bg-base", custom.bg);
  set("--glass-blur", custom.blur != null ? `${custom.blur}px` : null);

  // Effect/motion intensity — read by BackgroundFX and CSS.
  const baseIntensity = theme?.fx.intensity ?? 0.7;
  const intensity = custom.reduceMotion ? 0 : (custom.motion ?? baseIntensity);
  root.style.setProperty("--fx-intensity", String(intensity));
  root.dataset.motion = intensity > 0 ? "on" : "off";
  root.dataset.reduceTransparency = custom.reduceTransparency ? "on" : "off";

  // When a moving background is active, the chrome drops its live blur (see globals.css) so the
  // backdrop-filter never re-composites the animation — which is what caused the flicker.
  const animatedKinds = ["stars", "synthwave", "ocean", "matrix", "petals", "shader"];
  const animated = !!theme && intensity > 0 && animatedKinds.includes(theme.fx.kind);
  root.dataset.animatedBg = animated ? "on" : "off";
}
