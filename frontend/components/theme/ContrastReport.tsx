"use client";

import { useEffect, useState } from "react";

import { flatten, judgeContrast } from "@/lib/theme/color";
import { readTokens } from "@/lib/theme/tokens";
import { useTheme } from "@/store/theme";

/** The pairs that actually decide whether the app is readable. Surfaces are composited over the
 *  page background first, because a 6%-alpha panel fill tells you nothing on its own. */
const PAIRS: { label: string; fg: string; bg: string; over?: string }[] = [
  { label: "Body text on panels", fg: "--text-primary", bg: "--glass-fill-strong", over: "--bg-base" },
  { label: "Muted text on panels", fg: "--text-secondary", bg: "--glass-fill-strong", over: "--bg-base" },
  { label: "Text on the background", fg: "--text-primary", bg: "--bg-base" },
  { label: "Reply bubble text", fg: "--text-primary", bg: "--bubble-ai", over: "--bg-base" },
  { label: "Your bubble text", fg: "--bubble-user-text", bg: "--bubble-user", over: "--bg-base" },
  { label: "Accent on panels", fg: "--accent", bg: "--glass-fill-strong", over: "--bg-base" },
];

/**
 * Live WCAG check on the combinations a theme can actually break.
 *
 * It warns rather than blocks — it's the user's app, and a deliberately low-contrast ambient theme
 * is a legitimate choice. But shipping a builder that lets you land on white-on-white with no
 * signal would be worse than not shipping one.
 */
export function ContrastReport() {
  const themeId = useTheme((s) => s.themeId);
  const custom = useTheme((s) => s.customs[s.themeId]);
  const [rows, setRows] = useState<{ label: string; ratio: number; ok: boolean }[]>([]);

  useEffect(() => {
    // Measure after the change has hit :root, so we grade what's on screen.
    const id = window.setTimeout(() => {
      const t = readTokens();
      const out: { label: string; ratio: number; ok: boolean }[] = [];
      for (const p of PAIRS) {
        const backdrop = p.over ? t[p.over] : undefined;
        const bg = backdrop ? flatten(t[p.bg] ?? "", backdrop) : t[p.bg];
        const fg = backdrop ? flatten(t[p.fg] ?? "", bg ?? backdrop) : t[p.fg];
        if (!fg || !bg) continue;
        const verdict = judgeContrast(fg, bg);
        if (!verdict) continue; // gradients etc. — can't be graded honestly, so say nothing
        out.push({ label: p.label, ratio: verdict.ratio, ok: verdict.passesAA });
      }
      setRows(out);
    }, 90);
    return () => window.clearTimeout(id);
  }, [themeId, custom]);

  const failing = rows.filter((r) => !r.ok);
  if (rows.length === 0) return null;

  return (
    <div
      className="rounded-xl border px-3 py-2"
      style={{
        borderColor: failing.length ? "var(--warn)" : "var(--glass-stroke)",
        background: "var(--glass-fill-strong)",
      }}
    >
      <div className="mb-1 flex items-center gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wider text-ink-soft/55">Readability</span>
        <span className="text-[11px]" style={{ color: failing.length ? "var(--warn)" : "var(--ok)" }}>
          {failing.length ? `${failing.length} below WCAG AA` : "All pairs pass WCAG AA"}
        </span>
      </div>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2 text-[11px]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: r.ok ? "var(--ok)" : "var(--warn)" }}
            />
            <span className="min-w-0 flex-1 truncate text-ink-soft">{r.label}</span>
            <span className="tabular-nums" style={{ color: r.ok ? "var(--text-secondary)" : "var(--warn)" }}>
              {r.ratio.toFixed(1)}:1
            </span>
          </div>
        ))}
      </div>
      {failing.length > 0 && (
        <p className="mt-1 text-[10.5px] leading-snug text-ink-soft/70">
          4.5:1 is the AA bar for body text. Lighten the text or darken the surface — or keep it, if the
          look is what you're after.
        </p>
      )}
    </div>
  );
}
