"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * App-wide preferences — the things Settings owns.
 *
 * Deliberately separate from `store/theme.ts`: reduce-motion and reduce-transparency used to be
 * per-theme customizations, which meant switching theme could silently turn your accessibility
 * settings off again. They are properties of the person using the app, not of the palette, so
 * they live here and apply across every theme.
 */
export type StartupPage = "home" | "chat" | "last";

type PrefsState = {
  /** Which page GILD opens on. "last" resumes wherever you left off. */
  startupPage: StartupPage;
  lastView: string; // written on navigation so startupPage="last" has something to restore

  // Accessibility — global, not per-theme.
  reduceMotion: boolean;
  reduceTransparency: boolean;

  // Spoken replies. `ttsVoiceURI` empty = let the browser pick the best local voice.
  ttsVoiceURI: string;
  ttsRate: number; // 0.5 – 1.6

  /** Microphone used for capture. Empty = the system default input. Worth setting explicitly:
   *  the system default is often a device that hands back silence (a disconnected headset, a
   *  monitor's unused input), which looks exactly like a broken app. */
  micDeviceId: string;

  setStartupPage: (p: StartupPage) => void;
  setLastView: (v: string) => void;
  setReduceMotion: (b: boolean) => void;
  setReduceTransparency: (b: boolean) => void;
  setTtsVoiceURI: (v: string) => void;
  setTtsRate: (n: number) => void;
  setMicDeviceId: (v: string) => void;
};

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      startupPage: "home",
      lastView: "home",
      reduceMotion: false,
      reduceTransparency: false,
      ttsVoiceURI: "",
      ttsRate: 1.02, // matches the rate the speech hook used before it was configurable
      micDeviceId: "",
      setMicDeviceId: (micDeviceId) => set({ micDeviceId }),
      setStartupPage: (startupPage) => set({ startupPage }),
      setLastView: (lastView) => set({ lastView }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
      setReduceTransparency: (reduceTransparency) => set({ reduceTransparency }),
      setTtsVoiceURI: (ttsVoiceURI) => set({ ttsVoiceURI }),
      setTtsRate: (ttsRate) => set({ ttsRate }),
    }),
    { name: "gild-prefs" },
  ),
);

/** The view GILD should open on, given the saved preference. */
export function resolveStartupView(s: Pick<PrefsState, "startupPage" | "lastView">): string {
  if (s.startupPage === "last") return s.lastView || "home";
  return s.startupPage;
}
