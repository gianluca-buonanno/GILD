"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { FxDefaults } from "@/lib/theme/themes";
import { DEFAULT_THEME } from "@/lib/theme/themes";
import type { SimpleSpec, TokenMap } from "@/lib/theme/tokens";
import { RETIRED_THEMES } from "@/lib/theme/variants";

/** Per-theme user overrides, applied as inline CSS-var overrides on top of the theme's base tokens. */
export type Customization = {
  /** The builder's output: raw CSS custom properties. Wins over the legacy fields below. */
  tokens?: TokenMap;
  /** What the Simple layer was set to, kept so the builder can reopen with its sliders intact
   *  (the derived result already lives in `tokens`). */
  simple?: SimpleSpec;
  /** Explicit per-token pins from the Advanced layer. Kept separate from `tokens` so the builder
   *  knows which values the user chose versus which were derived — reverse-engineering that from
   *  the resolved map is guesswork. */
  advanced?: TokenMap;
  /** Per-theme effect overrides — kind, shader, intensity, density, speed. */
  fx?: Partial<FxDefaults>;

  // ── legacy shorthand, still honoured for already-persisted state ───────────
  accent?: string;
  accent2?: string;
  ink?: string;
  bg?: string;
  blur?: number; // px
  motion?: number; // 0..1
  density?: number; // 0..1
  speed?: number; // 0..1

  reduceTransparency?: boolean;
  reduceMotion?: boolean;
};

export type CustomTheme = {
  id: string; // "custom:<slug>"
  name: string;
  from: string; // base theme id it was forked from
  custom: Customization;
};

type ThemeState = {
  themeId: string;
  customs: Record<string, Customization>; // themeId -> overrides
  forks: CustomTheme[]; // user-saved themes
  cursorFx: boolean; // global: wallpapers follow the cursor
  clickFx: boolean; // global: wallpapers react to clicks
  setTheme: (id: string) => void;
  patch: (id: string, c: Customization) => void;
  replaceCustom: (id: string, c: Customization) => void;
  resetCustom: (id: string) => void;
  saveFork: (t: CustomTheme) => void;
  deleteFork: (id: string) => void;
  renameFork: (id: string, name: string) => void;
  setCursorFx: (b: boolean) => void;
  setClickFx: (b: boolean) => void;
};

type Persisted = Pick<ThemeState, "themeId" | "customs" | "forks" | "cursorFx" | "clickFx">;

/**
 * Six themes were retired in favour of variants (see lib/theme/variants.ts). Anyone sitting on one
 * must keep the look they chose, not silently fall back to the default — so their id is rewritten
 * to the kept base with the variant's palette merged UNDER any edits they'd already made.
 */
function migrateRetiredTheme(state: Persisted): Persisted {
  const retired = RETIRED_THEMES[state.themeId];
  if (!retired) return state;
  const prior = state.customs[state.themeId] ?? {};
  const onBase = state.customs[retired.base] ?? {};
  return {
    ...state,
    themeId: retired.base,
    customs: {
      ...state.customs,
      [retired.base]: {
        ...onBase,
        ...prior,
        // The variant supplies the palette; anything the user had explicitly set stays on top.
        tokens: { ...retired.tokens, ...(onBase.tokens ?? {}), ...(prior.tokens ?? {}) },
      },
    },
  };
}

export const useTheme = create<ThemeState>()(
  persist(
    (set) => ({
      themeId: DEFAULT_THEME,
      customs: {},
      forks: [],
      cursorFx: true,
      clickFx: true,
      setTheme: (id) => set({ themeId: id }),
      patch: (id, c) =>
        set((s) => ({ customs: { ...s.customs, [id]: { ...s.customs[id], ...c } } })),
      // Wholesale replace — the builder owns the whole object while editing, so a merge would make
      // removing an override impossible.
      replaceCustom: (id, c) => set((s) => ({ customs: { ...s.customs, [id]: c } })),
      resetCustom: (id) =>
        set((s) => {
          const next = { ...s.customs };
          delete next[id];
          return { customs: next };
        }),
      saveFork: (t) => set((s) => ({ forks: [...s.forks.filter((f) => f.id !== t.id), t] })),
      deleteFork: (id) => set((s) => ({ forks: s.forks.filter((f) => f.id !== id) })),
      renameFork: (id, name) =>
        set((s) => ({ forks: s.forks.map((f) => (f.id === id ? { ...f, name } : f)) })),
      setCursorFx: (b) => set({ cursorFx: b }),
      setClickFx: (b) => set({ clickFx: b }),
    }),
    {
      name: "gild-theme",
      version: 2,
      migrate: (persisted) => migrateRetiredTheme(persisted as Persisted) as never,
    },
  ),
);
