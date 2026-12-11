"use client";

import { useEffect, useRef, useState } from "react";

import { effectiveFx } from "@/lib/theme/apply";
import { themeBase } from "@/lib/theme/themes";
import { usePrefs } from "@/store/prefs";
import { useTheme } from "@/store/theme";

import { ShaderFX } from "./ShaderFX";

/** Canvas starfield with drift, twinkle, and occasional shooting stars (Space theme). */
function Starfield({ density, speed, still }: { density: number; speed: number; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    let raf = 0;
    let stars: { x: number; y: number; z: number; r: number; tw: number }[] = [];
    let shooting: { x: number; y: number; vx: number; vy: number; life: number }[] = [];

    const resize = () => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.floor(((w * h) / 9000) * (0.4 + density));
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        z: Math.random() * 0.8 + 0.2,
        r: Math.random() * 1.3 + 0.2,
        tw: Math.random() * Math.PI * 2,
      }));
    };
    resize();
    window.addEventListener("resize", resize);

    const spd = 0.2 + speed * 0.9;
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        if (!still) {
          s.tw += 0.02 + s.z * 0.03;
          s.y += s.z * 0.06 * spd;
          if (s.y > h) {
            s.y = 0;
            s.x = Math.random() * w;
          }
        }
        ctx.globalAlpha = Math.max(0, Math.min(1, 0.45 + Math.sin(s.tw) * 0.35)) * (0.4 + s.z * 0.6);
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = "#e6e9ff";
        ctx.fill();
      }
      if (!still) {
        if (Math.random() < 0.006 * (0.5 + speed)) {
          shooting.push({
            x: Math.random() * w * 0.9,
            y: Math.random() * h * 0.4,
            vx: 7 + Math.random() * 5,
            vy: 3 + Math.random() * 2,
            life: 1,
          });
        }
        for (const sh of shooting) {
          sh.x += sh.vx * spd * 2.2;
          sh.y += sh.vy * spd * 2.2;
          sh.life -= 0.012;
          const g = ctx.createLinearGradient(sh.x, sh.y, sh.x - sh.vx * 9, sh.y - sh.vy * 9);
          g.addColorStop(0, `rgba(255,255,255,${Math.max(0, sh.life)})`);
          g.addColorStop(1, "rgba(255,255,255,0)");
          ctx.globalAlpha = 1;
          ctx.strokeStyle = g;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(sh.x, sh.y);
          ctx.lineTo(sh.x - sh.vx * 9, sh.y - sh.vy * 9);
          ctx.stroke();
        }
        shooting = shooting.filter((s) => s.life > 0 && s.x < w + 80 && s.y < h + 80);
      }
      ctx.globalAlpha = 1;
    };

    if (still) {
      draw();
      return () => window.removeEventListener("resize", resize);
    }
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [density, speed, still]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

/** Neon perspective grid + scanline sun (Synthwave theme). */
function SynthGrid({ speed, still }: { speed: number; still: boolean }) {
  const dur = 9 / (0.5 + speed);
  return (
    <div className="absolute inset-0">
      <div
        className="absolute left-1/2 top-[44%] -translate-x-1/2 rounded-full"
        style={{
          height: "40vh",
          width: "40vh",
          background: "radial-gradient(circle, #ffd23f 0%, #ff45c7 55%, transparent 72%)",
          opacity: 0.5,
          WebkitMaskImage: "repeating-linear-gradient(to bottom, #000 0 7px, transparent 7px 12px)",
          maskImage: "repeating-linear-gradient(to bottom, #000 0 7px, transparent 7px 12px)",
        }}
      />
      <div className="absolute bottom-0 left-0 right-0 h-[52%] overflow-hidden" style={{ perspective: "320px" }}>
        <div
          className="absolute inset-[-20%] bottom-0"
          style={{
            transform: "rotateX(74deg)",
            transformOrigin: "bottom",
            backgroundImage:
              "linear-gradient(rgba(255,69,199,0.45) 1px, transparent 1px), linear-gradient(90deg, rgba(33,230,255,0.38) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            animation: still ? undefined : `gild-grid ${dur}s linear infinite`,
          }}
        />
      </div>
    </div>
  );
}

/** Layered swelling waves + rising bubbles (Ocean theme). */
function OceanWaves({ density, speed, still }: { density: number; speed: number; still: boolean }) {
  const d = 13 / (0.5 + speed);
  const bubbles = Math.round(6 + density * 14);
  return (
    <div className="absolute inset-x-0 bottom-0 h-[60%]">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="absolute inset-x-[-50%] bottom-0"
          style={{
            height: `${34 + i * 14}%`,
            background: `radial-gradient(120% 100% at 50% 100%, rgba(39,196,214,${0.2 - i * 0.05}), transparent 70%)`,
            transformOrigin: "bottom",
            animation: still ? undefined : `gild-wave ${d + i * 3}s ease-in-out ${i * 0.6}s infinite alternate`,
          }}
        />
      ))}
      {!still &&
        Array.from({ length: bubbles }).map((_, i) => (
          <span
            key={i}
            className="absolute bottom-0 rounded-full"
            style={{
              left: `${(i * 100) / bubbles}%`,
              width: 3 + (i % 3) * 2,
              height: 3 + (i % 3) * 2,
              background: "rgba(180,240,255,0.4)",
              animation: `gild-bubble ${6 + (i % 5)}s linear ${(i % 7) * 0.8}s infinite`,
            }}
          />
        ))}
    </div>
  );
}

/** Falling green glyph rain (Matrix theme). */
function MatrixRain({ density, speed, still }: { density: number; speed: number; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const font = 14;
    const glyphs = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾅﾆﾇ0123456789".split("");
    let w = 0;
    let h = 0;
    let raf = 0;
    let drops: number[] = [];
    let active: boolean[] = [];

    const resize = () => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.floor(w / font);
      drops = Array.from({ length: cols }, () => Math.random() * -h);
      active = Array.from({ length: cols }, () => Math.random() < 0.35 + density * 0.6);
    };
    resize();
    window.addEventListener("resize", resize);

    const spd = 0.3 + speed * 1.3;
    const draw = () => {
      ctx.fillStyle = "rgba(0,5,2,0.12)";
      ctx.fillRect(0, 0, w, h);
      ctx.font = `${font}px "Cascadia Code", Consolas, monospace`;
      for (let i = 0; i < drops.length; i++) {
        if (!active[i]) continue;
        const ch = glyphs[(Math.random() * glyphs.length) | 0];
        const x = i * font;
        const y = drops[i];
        ctx.fillStyle = "#22ff66";
        ctx.fillText(ch, x, y);
        ctx.fillStyle = "rgba(190,255,210,0.95)";
        ctx.fillText(ch, x, y - font);
        if (!still) {
          drops[i] += font * spd * 0.6 + Math.random() * 3;
          if (drops[i] > h && Math.random() > 0.975) drops[i] = Math.random() * -40;
        }
      }
    };

    if (still) {
      draw();
      return () => window.removeEventListener("resize", resize);
    }
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [density, speed, still]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

/** Drifting cherry-blossom petals (Sakura theme). */
function Petals({ density, speed, still }: { density: number; speed: number; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    let raf = 0;
    type P = { x: number; y: number; s: number; a: number; va: number; vy: number; vx: number };
    let petals: P[] = [];

    const mk = (): P => ({
      x: Math.random() * w,
      y: Math.random() * -h,
      s: 6 + Math.random() * 8,
      a: Math.random() * Math.PI * 2,
      va: (Math.random() - 0.5) * 0.05,
      vy: 0.5 + Math.random() * 1.1,
      vx: (Math.random() - 0.5) * 0.7,
    });
    const resize = () => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      petals = Array.from({ length: Math.floor((w / 32) * (0.4 + density)) }, mk);
    };
    resize();
    window.addEventListener("resize", resize);

    const spd = 0.4 + speed;
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const p of petals) {
        if (!still) {
          p.y += p.vy * spd;
          p.x += p.vx * spd + Math.sin(p.y * 0.012) * 0.6;
          p.a += p.va;
          if (p.y > h + 20) {
            p.y = -20;
            p.x = Math.random() * w;
          }
          if (p.x > w + 20) p.x = -20;
          if (p.x < -20) p.x = w + 20;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.fillStyle = "rgba(255,158,196,0.82)";
        ctx.beginPath();
        ctx.ellipse(0, 0, p.s, p.s * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    if (still) {
      draw();
      return () => window.removeEventListener("resize", resize);
    }
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [density, speed, still]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

/** Per-theme animated background. Sits behind all content; honors intensity + reduced-motion. */
export function BackgroundFX() {
  const themeId = useTheme((s) => s.themeId);
  const custom = useTheme((s) => s.customs[s.themeId]);
  const cursorFx = useTheme((s) => s.cursorFx);
  const clickFx = useTheme((s) => s.clickFx);
  const prefReduceMotion = usePrefs((s) => s.reduceMotion);
  // The EFFECTIVE fx — theme defaults with the builder's per-theme overrides folded in, so
  // changing kind/shader/intensity in the theme builder updates the wallpaper live.
  const fx = effectiveFx(themeId, custom ?? {});

  const [osReduced, setOsReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const h = () => setOsReduced(m.matches);
    h();
    m.addEventListener?.("change", h);
    return () => m.removeEventListener?.("change", h);
  }, []);

  if (!fx || fx.kind === "none" || fx.kind === "blobs") return null;
  const intensity = prefReduceMotion ? 0 : fx.intensity;
  if (intensity <= 0) return null;
  // Only the explicit per-theme "Reduce motion" toggle fully freezes the wallpaper. OS-level
  // prefers-reduced-motion just CALMS it (slower) — these animated wallpapers are the point of the
  // themes, so freezing them all on a system accessibility flag is the wrong default.
  const reduce = !!custom?.reduceMotion || prefReduceMotion;
  const calm = osReduced && !reduce;
  const density = fx.density;
  const speed = fx.speed * (calm ? 0.45 : 1);
  const colorKey = `${themeId}:${custom?.tokens?.["--accent"] ?? custom?.accent ?? ""}:${custom?.tokens?.["--accent-2"] ?? custom?.accent2 ?? ""}`;

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={{ opacity: Math.min(1, intensity) }}
    >
      {fx.kind === "shader" && fx.shader && (
        <ShaderFX
          key={fx.shader}
          shader={fx.shader}
          density={density}
          speed={speed}
          reduce={reduce}
          dark={themeBase(themeId) === "dark"}
          colorKey={colorKey}
          cursorFx={cursorFx}
          clickFx={clickFx}
        />
      )}
      {fx.kind === "stars" && <Starfield density={density} speed={speed} still={reduce} />}
      {fx.kind === "synthwave" && <SynthGrid speed={speed} still={reduce} />}
      {fx.kind === "ocean" && <OceanWaves density={density} speed={speed} still={reduce} />}
      {fx.kind === "matrix" && <MatrixRain density={density} speed={speed} still={reduce} />}
      {fx.kind === "petals" && <Petals density={density} speed={speed} still={reduce} />}
    </div>
  );
}
