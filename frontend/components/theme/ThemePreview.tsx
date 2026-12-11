"use client";

import { ActionPill } from "@/components/chat/ChatActions";
import { GlassButton } from "@/components/glass/GlassButton";
import { Plus, Refresh, Speaker } from "@/components/icons";

/**
 * A compact sample of real GILD chrome, for judging a theme inside Settings.
 *
 * The theme builder used to float over the live app, so you judged your colours against actual
 * content. Inside a Settings page you'd otherwise be previewing a form. This uses the REAL
 * components — the same ActionPill, GlassButton and bubble tokens the app renders — rather than a
 * hand-drawn mock, so the preview cannot drift from the app as the UI changes.
 *
 * The animated wallpaper needs no mock: it's behind everything, including this page.
 */
export function ThemePreview() {
  return (
    <div className="space-y-1.5">
      <div className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Preview</div>
      <div className="tile space-y-3 p-3">
        {/* a user turn + a reply, using the same bubble tokens as Chat */}
        <div className="flex justify-end">
          <div
            className="max-w-[70%] rounded-3xl rounded-br-md px-3.5 py-2 text-[13px] leading-relaxed shadow-[var(--shadow-soft)]"
            style={{ background: "var(--bubble-user)", color: "var(--bubble-user-text)" }}
          >
            Summarise this in three bullets
          </div>
        </div>
        <div className="flex justify-start">
          <div
            className="max-w-[80%] rounded-3xl rounded-bl-md border px-3.5 py-2 text-[13px] leading-relaxed text-ink shadow-[var(--shadow-soft)]"
            style={{ background: "var(--bubble-ai)", borderColor: "var(--bubble-ai-stroke)" }}
          >
            Here&apos;s the short version — <span style={{ color: "var(--accent)" }}>with an accent</span> and{" "}
            <code className="rounded px-1 py-0.5 text-[12px]" style={{ background: "var(--code-surface)", color: "var(--code-ink)" }}>
              some code
            </code>
            .
          </div>
        </div>

        {/* the real control vocabulary */}
        <div className="flex flex-wrap items-center justify-center gap-2 border-t border-[var(--glass-stroke)] pt-2.5">
          <GlassButton className="h-8 gap-1.5 px-2.5 text-xs">Model</GlassButton>
          <ActionPill onClick={() => {}} title="Sample">
            <Refresh size={13} /> Regenerate
          </ActionPill>
          <ActionPill onClick={() => {}} title="Sample">
            <Plus size={13} /> New
          </ActionPill>
          <ActionPill onClick={() => {}} active title="Sample">
            <Speaker size={13} /> Speak
          </ActionPill>
        </div>

        {/* status colours, which nothing else on this page would show */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["ok", "success"],
              ["warn", "warning"],
              ["info", "info"],
              ["danger", "danger"],
            ] as const
          ).map(([k, label]) => (
            <span
              key={k}
              className="rounded-full px-2 py-0.5 text-[10.5px]"
              style={{ background: `var(--${k}-soft)`, color: `var(--${k})` }}
            >
              {label}
            </span>
          ))}
          <span className="ml-auto text-[10.5px] text-ink-soft">muted text</span>
        </div>
      </div>
    </div>
  );
}
