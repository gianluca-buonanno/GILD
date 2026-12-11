"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useAnimationControls } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Globe, Shield } from "@/components/icons";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

// Fixed status colors — intentionally hard-coded so they never shift with the active theme.
const LOCAL_GREEN = "#22c55e";
const NETWORK_BLUE = "#3b82f6";
const LOCK_PURPLE = "#8b5cf6";

type NetState = { offline: boolean };

/** Press-and-hold to confirm; drives an animated ring. Fires onComplete once at full hold. */
export function NetworkToggle() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["network"], queryFn: () => getJSON<NetState>("/api/kernel/network") });
  const offline = data?.offline ?? false;

  const [flash, setFlash] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const post = (path: string, body: unknown) =>
    fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const flashTimer = useRef<number | null>(null);
  const showFlash = useCallback((msg: string, ms = 1800) => {
    setFlash(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), ms);
  }, []);
  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const onToggle = async () => {
    try {
      const res = await post("/api/kernel/network", { offline: !offline });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      qc.invalidateQueries({ queryKey: ["network"] });
      qc.invalidateQueries({ queryKey: ["capabilities"] });
    } catch {
      showFlash("Couldn't reach the server", 2200);
    }
  };

  if (!mounted) return null;

  return (
    <div className="relative">
      <div className="tile flex items-center gap-2 px-2.5 py-1.5">
        <span
          className="grid h-4 w-4 place-items-center"
          style={{ color: offline ? LOCAL_GREEN : NETWORK_BLUE }}
        >
          {offline ? <Shield size={16} /> : <Globe size={16} />}
        </span>
        <span className="hidden w-[3.5rem] text-[12px] font-medium text-ink sm:inline-block">
          {offline ? "Local" : "Network"}
        </span>

        {/* mode switch (ON = Network) */}
        <button
          type="button"
          role="switch"
          aria-checked={!offline}
          aria-label="Toggle network access"
          onClick={onToggle}
          className="relative h-[22px] w-[40px] shrink-0 rounded-full transition-colors"
          style={{
            background: offline ? LOCAL_GREEN : NETWORK_BLUE,
            cursor: "pointer",
          }}
        >
          <motion.span
            className="absolute top-[2px] left-[2px] h-[18px] w-[18px] rounded-full bg-white shadow"
            animate={{ x: offline ? 0 : 18 }}
            transition={SNAPPY}
          />
        </button>

        <span className="mx-0.5 h-5 w-px bg-[var(--glass-stroke)]" />
      </div>

      <AnimatePresence>
        {flash && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SNAPPY}
            className="tile absolute right-0 top-[calc(100%+6px)] z-20 whitespace-nowrap px-3 py-1.5 text-[11px] text-ink"
          >
            {flash}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
