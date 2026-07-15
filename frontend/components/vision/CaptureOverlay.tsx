"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { SNAPPY } from "@/lib/motion";
import type { CaptureFrame } from "@/lib/vision/capture";

type Rect = { x: number; y: number; w: number; h: number };
type Region = { x: number; y: number; w: number; h: number };
type Geo = { offX: number; offY: number; dispW: number; dispH: number };

const MIN = 8; // min drag size (display px) before a selection counts

/**
 * Full-viewport lasso over a frozen screenshot. Everything OUTSIDE the drawn box is dimmed
 * (that dim IS the privacy fence, made visible). On confirm we map the display-space rectangle
 * back to source-image pixels — using the exact INTEGER display dimensions and the geometry
 * captured at mousedown, so fractional scaling and mid-drag window resizes can't skew the crop.
 */
export function CaptureOverlay({
  frame,
  onCancel,
  onConfirm,
}: {
  frame: CaptureFrame;
  onCancel: () => void;
  onConfirm: (region: Region) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [sel, setSel] = useState<Rect | null>(null);
  const drawing = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const geoRef = useRef<Geo | null>(null); // geometry frozen for the current drag

  useLayoutEffect(() => {
    const set = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    set();
    window.addEventListener("resize", set);
    return () => window.removeEventListener("resize", set);
  }, []);

  // Fitted (letterboxed, centered) placement of the frame in the viewport. Display dims are
  // INTEGERS so the canvas pixel buffer and the CSS box are the same size (no browser rescale).
  const scale = vp.w && vp.h ? Math.min(vp.w / frame.width, vp.h / frame.height) : 1;
  const dispW = Math.max(1, Math.floor(frame.width * scale));
  const dispH = Math.max(1, Math.floor(frame.height * scale));
  const offX = Math.round((vp.w - dispW) / 2);
  const offY = Math.round((vp.h - dispH) / 2);
  const liveGeo: Geo = { offX, offY, dispW, dispH };

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || dispW < 1 || dispH < 1) return;
    c.width = dispW;
    c.height = dispH;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(frame.canvas, 0, 0, frame.width, frame.height, 0, 0, dispW, dispH);
  }, [frame, dispW, dispH]);

  const clampTo = (g: Geo, cx: number, cy: number) => ({
    x: Math.min(Math.max(cx, g.offX), g.offX + g.dispW),
    y: Math.min(Math.max(cy, g.offY), g.offY + g.dispH),
  });

  const valid = !!sel && sel.w > MIN && sel.h > MIN;

  const commit = useCallback(() => {
    const g = geoRef.current ?? liveGeo;
    if (!sel || sel.w <= MIN || sel.h <= MIN || g.dispW < 1 || g.dispH < 1) return;
    const kx = frame.width / g.dispW; // exact display->source scale, per axis
    const ky = frame.height / g.dispH;
    onConfirm({
      x: (sel.x - g.offX) * kx,
      y: (sel.y - g.offY) * ky,
      w: sel.w * kx,
      h: sel.h * ky,
    });
    // (cropRegion clamps to source bounds, so any sub-pixel overshoot is absorbed there.)
  }, [sel, frame.width, frame.height, offX, offY, dispW, dispH, onConfirm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      else if (e.key === "Enter") commit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, commit]);

  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const g = { offX, offY, dispW, dispH };
    geoRef.current = g; // freeze geometry for this whole drag
    const p = clampTo(g, e.clientX, e.clientY);
    start.current = p;
    drawing.current = true;
    setSel({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const onMove = (e: React.MouseEvent) => {
    const g = geoRef.current;
    if (!drawing.current || !start.current || !g) return;
    const p = clampTo(g, e.clientX, e.clientY);
    const s = start.current;
    setSel({
      x: Math.min(s.x, p.x),
      y: Math.min(s.y, p.y),
      w: Math.abs(p.x - s.x),
      h: Math.abs(p.y - s.y),
    });
  };
  const onUp = () => {
    drawing.current = false;
  };

  const srcScale = frame.width / dispW; // for the live size readout
  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.14 }}
        className="fixed inset-0 z-[9998] cursor-crosshair select-none overflow-hidden"
        style={{ background: "#0b0f14" }}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
      >
        {/* frozen screenshot */}
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute"
          style={{ left: offX, top: offY, width: dispW, height: dispH }}
        />

        {/* uniform scrim until a box exists */}
        {!valid && <div className="pointer-events-none absolute inset-0" style={{ background: "rgba(3,6,10,0.5)" }} />}

        {/* the selection = the fence (box-shadow darkens everything outside it) */}
        {sel && (
          <div
            className="sage-fence pointer-events-none absolute"
            style={{
              left: sel.x,
              top: sel.y,
              width: sel.w,
              height: sel.h,
              boxShadow: "0 0 0 9999px rgba(3,6,10,0.55), 0 0 22px rgba(0,0,0,0.35)",
              border: "1.5px solid var(--accent)",
              borderRadius: 2,
            }}
          >
            {valid && (
              <span
                className="absolute -top-6 left-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-white"
                style={{ background: "var(--accent)" }}
              >
                {Math.round(sel.w * srcScale)} × {Math.round(sel.h * srcScale)}
              </span>
            )}
          </div>
        )}

        {/* instruction chip */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SNAPPY}
          className="pointer-events-none absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-[12.5px] text-white"
          style={{ background: "rgba(10,14,20,0.72)", border: "1px solid rgba(255,255,255,0.14)" }}
        >
          Drag a box around what GILD may read · <span style={{ color: "var(--accent)" }}>only that box is sent</span> · Esc to cancel
        </motion.div>

        {/* actions */}
        <div
          className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            onClick={onCancel}
            className="rounded-full px-4 py-2 text-[13px] font-medium text-white"
            style={{ background: "rgba(10,14,20,0.72)", border: "1px solid rgba(255,255,255,0.14)" }}
          >
            Cancel
          </button>
          <button
            onClick={commit}
            disabled={!valid}
            className="rounded-full px-4 py-2 text-[13px] font-semibold text-white transition-opacity disabled:opacity-40"
            style={{ background: "var(--accent)" }}
          >
            Read this area
          </button>
        </div>

        <style>{`
          .sage-fence::before {
            content: "";
            position: absolute;
            inset: 0;
            background:
              linear-gradient(90deg, var(--accent) 50%, transparent 50%) repeat-x,
              linear-gradient(90deg, var(--accent) 50%, transparent 50%) repeat-x,
              linear-gradient(0deg, var(--accent) 50%, transparent 50%) repeat-y,
              linear-gradient(0deg, var(--accent) 50%, transparent 50%) repeat-y;
            background-size: 12px 2px, 12px 2px, 2px 12px, 2px 12px;
            background-position: 0 0, 0 100%, 0 0, 100% 0;
            animation: sage-ants 0.5s infinite linear;
          }
          @keyframes sage-ants {
            to { background-position: 12px 0, -12px 100%, 0 -12px, 100% 12px; }
          }
        `}</style>
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
