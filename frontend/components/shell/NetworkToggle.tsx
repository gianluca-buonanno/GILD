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

type NetState = { offline: boolean; locked: boolean };

/** Press-and-hold to confirm; drives an animated ring. Fires onComplete once at full hold. */
function useHold(onComplete: () => void, ms = 3000) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const raf = useRef<number | null>(null);
  const startT = useRef(0);

  const step = useCallback(
    (t: number) => {
      if (!startT.current) startT.current = t;
      const p = Math.min(1, (t - startT.current) / ms);
      setProgress(p);
      if (p >= 1) {
        raf.current = null;
        startT.current = 0;
        setHolding(false);
        setProgress(0);
        onComplete();
        return;
      }
      raf.current = requestAnimationFrame(step);
    },
    [ms, onComplete],
  );

  const begin = useCallback(() => {
    if (raf.current != null) return;
    startT.current = 0;
    setHolding(true);
    raf.current = requestAnimationFrame(step);
  }, [step]);

  const cancel = useCallback(() => {
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
    startT.current = 0;
    setHolding(false);
    setProgress(0);
  }, []);

  useEffect(() => () => cancel(), [cancel]);
  return { progress, holding, begin, cancel };
}

function LockButton({ locked, onToggleLock }: { locked: boolean; onToggleLock: () => void }) {
  const { progress, holding, begin, cancel } = useHold(onToggleLock, 3000);
  const C = 2 * Math.PI * 12.5;
  const jiggle = useAnimationControls();
  const prevLocked = useRef(locked);

  // A subtle "snap shut" wobble when it locks. The shackle swing-open on unlock is declarative
  // (on the shackle path itself), so we only fire the one-shot wobble here.
  useEffect(() => {
    if (locked === prevLocked.current) return;
    prevLocked.current = locked;
    if (locked) {
      jiggle.start({ rotate: [0, -9, 7, -4, 0], transition: { duration: 0.42, ease: "easeInOut" } });
    } else {
      jiggle.set({ rotate: 0 });
    }
  }, [locked, jiggle]);

  return (
    <button
      type="button"
      aria-label={locked ? "Hold 3s to unlock network mode" : "Hold 3s to lock network mode"}
      title={locked ? "Hold to unlock" : "Hold to lock"}
      onPointerDown={begin}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => e.preventDefault()}
      className="relative grid h-8 w-8 touch-none select-none place-items-center rounded-full"
    >
      <svg className="absolute inset-0" width="32" height="32" viewBox="0 0 32 32" fill="none">
        {/* base ring */}
        <circle cx="16" cy="16" r="12.5" stroke={LOCK_PURPLE} strokeOpacity={0.5} strokeWidth="2" />
        {/* hold-to-confirm progress */}
        {(holding || progress > 0) && (
          <circle
            cx="16"
            cy="16"
            r="12.5"
            stroke={LOCK_PURPLE}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
            transform="rotate(-90 16 16)"
          />
        )}
        {/* solid padlock, centered on (16,16) with even spacing inside the larger ring.
            The right leg stays planted in the body; only the left leg lifts out on unlock, so
            the shackle never tilts or clips through the body. */}
        <motion.g animate={jiggle}>
          {/* left leg — retracts to a clearly-detached short stub when unlocked (flat tip so the
              gap reads fully, no round-cap overhang); extends into the body when locked. */}
          <motion.line
            x1="13.5"
            y1="12.5"
            x2="13.5"
            initial={false}
            animate={{ y2: locked ? 16.7 : 13.7 }}
            transition={{ type: "spring", stiffness: 320, damping: 22 }}
            stroke={LOCK_PURPLE}
            strokeWidth="2.2"
            strokeLinecap="butt"
          />
          {/* right leg + arc (static) */}
          <path
            d="M18.5 16.7V12.5A2.5 2.5 0 0 0 13.5 12.5"
            fill="none"
            stroke={LOCK_PURPLE}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* body — drawn over the leg bottoms so they read as inserted */}
          <rect x="11.5" y="16.2" width="9" height="5.5" rx="1.6" fill={LOCK_PURPLE} />
          {/* keyhole */}
          <circle cx="16" cy="18.7" r="1" fill="#241a4d" />
          <rect x="15.45" y="18.7" width="1.1" height="2" rx="0.4" fill="#241a4d" />
        </motion.g>
      </svg>
    </button>
  );
}

export function NetworkToggle() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["network"], queryFn: () => getJSON<NetState>("/api/kernel/network") });
  const offline = data?.offline ?? false;
  const locked = data?.locked ?? false;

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
    if (locked) {
      showFlash("Locked — hold the lock to change", 2200);
      return;
    }
    try {
      const res = await post("/api/kernel/network", { offline: !offline });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      qc.invalidateQueries({ queryKey: ["network"] });
      qc.invalidateQueries({ queryKey: ["capabilities"] });
    } catch {
      showFlash("Couldn't reach the server", 2200);
    }
  };

  const onToggleLock = useCallback(async () => {
    try {
      const res = await post("/api/kernel/network/lock", { locked: !locked });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      qc.invalidateQueries({ queryKey: ["network"] });
      qc.invalidateQueries({ queryKey: ["capabilities"] });
      showFlash(!locked ? "Locked" : "Unlocked", 1400);
    } catch {
      showFlash("Couldn't reach the server", 2200);
    }
  }, [locked, qc, showFlash]);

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
            opacity: locked ? 0.6 : 1,
            cursor: locked ? "not-allowed" : "pointer",
          }}
        >
          <motion.span
            className="absolute top-[2px] left-[2px] h-[18px] w-[18px] rounded-full bg-white shadow"
            animate={{ x: offline ? 0 : 18 }}
            transition={SNAPPY}
          />
        </button>

        <span className="mx-0.5 h-5 w-px bg-[var(--glass-stroke)]" />
        <LockButton locked={locked} onToggleLock={onToggleLock} />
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
