import type { CSSProperties } from "react";

export type MarkState = "idle" | "thinking" | "executing";

/** GILD's brand mark: a little CMD/monitor with a face — a kaomoji "termling" whose EXPRESSION
 *  changes with what GILD is doing, so each state reads at a glance:
 *    idle  ` >_0 `  — relaxed, blinking cursor
 *    thinking ` o_o ` looking up with a cycling `…`
 *    executing ` >_< ` — squinting, working, with an energetic bob + scanline
 *    (hover)  ` ^‿^ ` — a happy little grin
 *  All motion is CSS (see `.gild-mark` in globals.css) and disabled under prefers-reduced-motion.
 *  Inherits `currentColor`, so it works white-on-accent (sidebar) or tinted (headers/bubbles). */
export function GildMark({
  size = 24,
  state = "idle",
  className = "",
  style,
}: {
  size?: number;
  state?: MarkState;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`gild-mark ${className}`}
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label="GILD"
      style={style}
    >
      {/* the screen / terminal head */}
      <rect className="gm-screen" x="2.5" y="4" width="19" height="16" rx="3.4" stroke="currentColor" strokeWidth="1.7" />

      {/* ── idle:  >_0  ─────────────────────────────── */}
      <g className="gm-face gm-idle">
        <g className="gm-eyes-idle">
          <path d="M8.6 9.5 L10 10.5 L8.6 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="14.7" cy="10.5" r="1.2" stroke="currentColor" strokeWidth="1.4" />
        </g>
        <rect className="gm-mouth-idle" x="10.5" y="13.5" width="3" height="1.3" rx="0.6" fill="currentColor" />
      </g>

      {/* ── thinking:  o_o  with cycling …  ─────────── */}
      <g className="gm-face gm-think">
        <g className="gm-dots">
          <circle className="gm-dot gm-d1" cx="9.4" cy="6.7" r="0.6" fill="currentColor" />
          <circle className="gm-dot gm-d2" cx="12" cy="6.7" r="0.6" fill="currentColor" />
          <circle className="gm-dot gm-d3" cx="14.6" cy="6.7" r="0.6" fill="currentColor" />
        </g>
        <g className="gm-glance">
          <circle cx="9.6" cy="10.6" r="1.2" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="14.4" cy="10.6" r="1.2" stroke="currentColor" strokeWidth="1.4" />
        </g>
        <rect x="11" y="13.7" width="2" height="1" rx="0.5" fill="currentColor" />
      </g>

      {/* ── executing:  >_<  building  ──────────────── */}
      <g className="gm-face gm-build">
        <rect className="gm-scan" x="4" y="5.4" width="16" height="0.75" rx="0.37" fill="currentColor" opacity="0.4" />
        <path d="M8.5 9.4 L10 10.5 L8.5 11.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M15.5 9.4 L14 10.5 L15.5 11.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect className="gm-mouth-build" x="10.4" y="13.4" width="3.2" height="1.5" rx="0.6" fill="currentColor" />
      </g>

      {/* ── hover:  ^‿^  happy  ─────────────────────── */}
      <g className="gm-face gm-happy">
        <path d="M8.4 11 L9.6 9.6 L10.8 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M13.2 11 L14.4 9.6 L15.6 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10.1 13.2 Q12 15.1 13.9 13.2" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}
