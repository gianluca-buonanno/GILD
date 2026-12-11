"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePrefs } from "@/store/prefs";

/** Browser text-to-speech ("spoken answers"). Prefers the OS's LOCAL voices so audio is synthesized
 *  on-device — nothing is sent to a cloud TTS service. Uses the standard Web Speech API. */
export function useSpeech() {
  // Resolved AFTER mount, not during render. Reading `window` while rendering makes this false on
  // the server and true on the client's first pass, and any caller that hides itself when speech
  // is unsupported (SpeakToggle returns null) then hydrates into a different tree. Starting false
  // everywhere keeps the first client render identical to the server's.
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setSupported(typeof window !== "undefined" && "speechSynthesis" in window);
  }, []);
  const [enabled, setEnabled] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!supported) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const voiceURI = usePrefs((s) => s.ttsVoiceURI);
  const rate = usePrefs((s) => s.ttsRate);

  const pickVoice = useCallback(() => {
    // An explicit choice from Settings always wins; otherwise fall back to the best local voice.
    const chosen = voiceURI ? voices.find((v) => v.voiceURI === voiceURI) : null;
    if (chosen) return chosen;
    const local = voices.filter((v) => v.localService);
    return (
      local.find((v) => v.lang.toLowerCase().startsWith("en")) ||
      local[0] ||
      voices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
      voices[0] ||
      null
    );
  }, [voices, voiceURI]);

  const speak = useCallback(
    (text: string) => {
      if (!supported) return;
      const clean = (text || "")
        .replace(/```[\s\S]*?```/g, " code block ")
        .replace(/\[(.*?)\]\((.*?)\)/g, "$1")
        .replace(/[*_`#>~|]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!clean) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      const v = pickVoice();
      if (v) u.voice = v;
      u.rate = rate;
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    },
    [supported, pickVoice, rate],
  );

  const cancel = useCallback(() => {
    if (supported) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  const toggle = useCallback(() => {
    setEnabled((e) => {
      if (e) window.speechSynthesis?.cancel();
      return !e;
    });
  }, []);

  return { supported, enabled, setEnabled, toggle, speaking, speak, cancel, voices, hasLocalVoice: voices.some((v) => v.localService) };
}

export type Speech = ReturnType<typeof useSpeech>;

/** Speak a single streamed answer once it finishes (when "Speak" is on). Used by the single-answer
 *  surfaces (Workspace Ask, Screen Sage, Deep Research) — Chat drives TTS off its message list. */
export function useAutoSpeak(text: string, active: boolean, speech: Speech) {
  const spokenRef = useRef<string>("");
  useEffect(() => {
    if (!speech.enabled) {
      spokenRef.current = ""; // re-enabling should speak the current answer fresh
      return;
    }
    if (active) return; // still streaming
    const t = (text || "").trim();
    if (t && t !== spokenRef.current) {
      spokenRef.current = t;
      speech.speak(t);
    }
  }, [text, active, speech.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}
