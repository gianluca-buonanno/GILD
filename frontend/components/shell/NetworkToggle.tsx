"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Globe, Lock, LockOpen, Shield } from "@/components/icons";
import { API_BASE, getJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";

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
  const C = 2 * Math.PI * 11;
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
      <svg className="absolute inset-0" width="32" height="32" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="11" fill="none" stroke="var(--glass-stroke)" strokeWidth="2" />
        {(holding || progress > 0) && (
          <circle
            cx="16"
            cy="16"
            r="11"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
            transform="rotate(-90 16 16)"
          />
        )}
      </svg>
      <motion.span
        animate={{ scale: holding ? 1.15 : 1 }}
        transition={SNAPPY}
        style={{ color: locked ? "var(--accent)" : "var(--text-secondary)" }}
        className="grid place-items-center"
      >
        {locked ? <Lock size={15} /> : <LockOpen size={15} />}
      </motion.span>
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
        <span style={{ color: offline ? "var(--ok)" : "var(--accent)" }}>
          {offline ? <Shield size={16} /> : <Globe size={16} />}
        </span>
        <span className="hidden text-[12px] font-medium text-ink sm:inline">
          {offline ? "Local only" : "Network"}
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
            background: offline ? "color-mix(in srgb, var(--ok) 45%, transparent)" : "var(--accent)",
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
