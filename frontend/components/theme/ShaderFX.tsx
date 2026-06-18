"use client";

import { useEffect, useRef } from "react";

import { type ShaderName, VERT, fragSource } from "@/lib/theme/shaders";

type RGB = [number, number, number];

function parseColor(s: string): RGB | null {
  const v = s.trim();
  if (!v) return null;
  if (v.startsWith("#")) {
    let h = v.slice(1);
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (h.length !== 6) return null;
    const n = parseInt(h, 16);
    if (Number.isNaN(n)) return null;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const m = v.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(",").map((x) => parseFloat(x));
    if (p.length >= 3) return [(p[0] || 0) / 255, (p[1] || 0) / 255, (p[2] || 0) / 255];
  }
  return null;
}

function readColors(dark: boolean): { c1: RGB; c2: RGB; c3: RGB } {
  const cs = getComputedStyle(document.documentElement);
  const c1 = parseColor(cs.getPropertyValue("--accent")) ?? [0.55, 0.49, 1];
  const c2 = parseColor(cs.getPropertyValue("--accent-2")) ?? c1;
  const c3 =
    parseColor(cs.getPropertyValue("--fx-base")) ?? (dark ? [0.03, 0.04, 0.08] : [0.9, 0.92, 0.96]);
  return { c1, c2, c3 };
}

/** Renders one interactive fragment-shader wallpaper full-screen behind the app. */
export function ShaderFX({
  shader,
  density,
  speed,
  reduce,
  dark,
  colorKey,
  cursorFx,
  clickFx,
}: {
  shader: ShaderName;
  density: number;
  speed: number;
  reduce: boolean;
  dark: boolean;
  colorKey: string;
  cursorFx: boolean;
  clickFx: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorsRef = useRef<{ c1: RGB; c2: RGB; c3: RGB }>({ c1: [0.55, 0.49, 1], c2: [0.55, 0.49, 1], c3: [0.03, 0.04, 0.08] });
  const mouseRef = useRef({ tx: 0.5, ty: 0.5, x: 0.5, y: 0.5 });
  const clickRef = useRef({ x: 0.5, y: 0.5, t: -1e9 });
  const paramsRef = useRef({ density, speed, cursorFx, clickFx });
  paramsRef.current = { density, speed, cursorFx, clickFx };

  // Re-read palette when the theme or a color customization changes (no GL re-init).
  useEffect(() => {
    colorsRef.current = readColors(dark);
  }, [colorKey, dark]);

  // Global pointer tracking — persists across shader swaps. Canvas is pointer-events:none, so we
  // read window-level pointer events (the cursor is over the app chrome, not the wallpaper).
  useEffect(() => {
    const move = (e: PointerEvent) => {
      mouseRef.current.tx = e.clientX / window.innerWidth;
      mouseRef.current.ty = 1 - e.clientY / window.innerHeight;
    };
    const down = (e: PointerEvent) => {
      if (!paramsRef.current.clickFx) return; // click effects disabled globally
      clickRef.current.x = e.clientX / window.innerWidth;
      clickRef.current.y = 1 - e.clientY / window.innerHeight;
      clickRef.current.t = performance.now();
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", down, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", down);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = (canvas.getContext("webgl", { antialias: false, alpha: false }) ||
      canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) {
      console.warn("[ShaderFX] WebGL unavailable — falling back to the theme gradient.");
      return; // no WebGL → theme's --bg-base shows through; no crash
    }

    // Allow the browser to restore a GPU-dropped context instead of staying permanently blank.
    const onLost = (e: Event) => e.preventDefault();
    canvas.addEventListener("webglcontextlost", onLost, false);

    colorsRef.current = readColors(dark);

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[ShaderFX] compile failed:", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, fragSource(shader));
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[ShaderFX] link failed:", gl.getProgramInfoLog(prog));
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const U = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = U("u_res"), uTime = U("u_time"), uMouse = U("u_mouse"), uClick = U("u_click");
    const uClickT = U("u_clickT"), uDensity = U("u_density"), uSpeed = U("u_speed");
    const uC1 = U("u_c1"), uC2 = U("u_c2"), uC3 = U("u_c3");

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const start = performance.now();
    const frame = () => {
      const now = performance.now();
      const pr = paramsRef.current;
      const m = mouseRef.current;
      // when cursor-follow is off, glide the mouse uniform back to center (no parallax/glow)
      const tx = pr.cursorFx ? m.tx : 0.5;
      const ty = pr.cursorFx ? m.ty : 0.5;
      m.x += (tx - m.x) * 0.08;
      m.y += (ty - m.y) * 0.08;
      const cl = clickRef.current;
      const col = colorsRef.current;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, m.x, m.y);
      gl.uniform2f(uClick, cl.x, cl.y);
      gl.uniform1f(uClickT, pr.clickFx ? (now - cl.t) / 1000 : 1e9);
      gl.uniform1f(uDensity, pr.density);
      gl.uniform1f(uSpeed, pr.speed);
      gl.uniform3f(uC1, col.c1[0], col.c1[1], col.c1[2]);
      gl.uniform3f(uC2, col.c2[0], col.c2[1], col.c2[2]);
      gl.uniform3f(uC3, col.c3[0], col.c3[1], col.c3[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const cleanup = () => {
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("webglcontextlost", onLost);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
      // NOTE: do NOT call WEBGL_lose_context.loseContext() here. Doing so permanently kills the
      // context, and any later re-init on the same canvas reuses a dead context → blank/static.
    };

    if (reduce) {
      mouseRef.current.x = 0.5;
      mouseRef.current.y = 0.5;
      frame(); // one static frame
      return cleanup;
    }

    let raf = 0;
    let running = true;
    const loop = () => {
      if (!running) return;
      if (!document.hidden) frame();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      cleanup();
    };
  }, [shader, reduce, dark]);

  return <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />;
}
