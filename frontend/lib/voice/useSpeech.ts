"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Browser text-to-speech ("spoken answers"). Prefers the OS's LOCAL voices so audio is synthesized
 *  on-device — nothing is sent to a cloud TTS service. Uses the standard Web Speech API. */
export function useSpeech() {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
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

  const pickVoice = useCallback(() => {
    const local = voices.filter((v) => v.localService);
    return (
      local.find((v) => v.lang.toLowerCase().startsWith("en")) ||
      local[0] ||
      voices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
      voices[0] ||
      null
    );
  }, [voices]);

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
      u.rate = 1.02;
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    },
    [supported, pickVoice],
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
