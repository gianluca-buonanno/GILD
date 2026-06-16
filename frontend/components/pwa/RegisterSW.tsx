"use client";

import { useEffect } from "react";

/** Registers the offline-shell service worker (production only; dev uses HMR). */
export function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline shell is best-effort */
    });
  }, []);
  return null;
}
