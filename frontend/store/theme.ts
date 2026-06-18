"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { DEFAULT_THEME } from "@/lib/theme/themes";

/** Per-theme user overrides. Applied as inline CSS-var overrides on top of the theme's base tokens. */
export type Customization = {
  accent?: string;
  accent2?: string;
  ink?: string;
  bg?: string; // advanced: base background override
  glassOpacity?: number; // 0..1 multiplier on glass fills
  blur?: number; // px
  motion?: number; // 0..1 master motion/effect intensity
  density?: number; // 0..1 particle/star/bubble density
  speed?: number; // 0..1 animation speed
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
  forks: CustomTheme[]; // user-saved forked themes
  cursorFx: boolean; // global: wallpapers follow the cursor
  clickFx: boolean; // global: wallpapers react to clicks
  setTheme: (id: string) => void;
  patch: (id: string, c: Customization) => void;
  resetCustom: (id: string) => void;
  saveFork: (t: CustomTheme) => void;
  deleteFork: (id: string) => void;
  setCursorFx: (b: boolean) => void;
  setClickFx: (b: boolean) => void;
};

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
      resetCustom: (id) =>
        set((s) => {
          const next = { ...s.customs };
          delete next[id];
          return { customs: next };
        }),
      saveFork: (t) =>
        set((s) => ({ forks: [...s.forks.filter((f) => f.id !== t.id), t] })),
      deleteFork: (id) =>
        set((s) => ({ forks: s.forks.filter((f) => f.id !== id) })),
      setCursorFx: (b) => set({ cursorFx: b }),
      setClickFx: (b) => set({ clickFx: b }),
    }),
    { name: "gild-theme" },
  ),
);
