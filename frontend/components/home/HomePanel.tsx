"use client";

import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import type { ReactNode } from "react";

import { GildMark } from "@/components/brand/GildMark";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import {
  Agent as AgentIcon,
  AlertIcon,
  Bell,
  ChatIcon,
  Documents as DocsIcon,
  Home as HomeIcon,
  Memory as MemoryIcon,
  Play,
  Refresh,
  Research as ResearchIcon,
  Tasks as TasksIcon,
} from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { API_BASE, getJSON } from "@/lib/api";
import { useHomeFeed } from "@/lib/home/useHomeFeed";
import { SNAPPY } from "@/lib/motion";
import { useChat } from "@/store/chat";
import { useUI } from "@/store/ui";

function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Still up";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function ago(iso?: string | null): string {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d}d ago`;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2 px-0.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">{title}</h3>
        {hint && <span className="text-[11px] text-ink-soft/50">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/** One actionable row. The whole card is the button — "jump back in" should never be a hunt. */
function Card({
  icon: Icon,
  title,
  sub,
  tone,
  action,
  onClick,
}: {
  icon: (p: { size?: number; className?: string }) => ReactNode;
  title: string;
  sub?: string;
  tone?: "warn" | "danger" | "accent";
  action?: string;
  onClick: () => void;
}) {
  const color = tone === "danger" ? "var(--danger)" : tone === "warn" ? "var(--warn)" : "var(--accent)";
  return (
    <motion.button
      onClick={onClick}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.995 }}
      transition={SNAPPY}
      className="tile flex w-full items-center gap-3 p-3 text-left"
      style={tone ? { borderColor: color } : undefined}
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: "var(--accent-soft)", color }}>
        <Icon size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-ink">{title}</span>
        {sub && <span className="mt-0.5 block truncate text-[11.5px] text-ink-soft">{sub}</span>}
      </span>
      {action && (
        <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--accent-soft)", color }}>
          {action}
        </span>
      )}
    </motion.button>
  );
}

/** Shown when a list is sliced, so the section count never disagrees with what's on screen. */
function MoreRow({ n, onClick }: { n: number; onClick: () => void }) {
  if (n <= 0) return null;
  return (
    <button
      onClick={onClick}
      className="w-full rounded-lg px-3 py-1.5 text-left text-[11.5px] text-ink-soft transition-colors hover:bg-[var(--accent-soft)] hover:text-ink"
    >
      +{n} more
    </button>
  );
}

function StatTile({
  icon: Icon,
  label,
  count,
  onClick,
}: {
  icon: (p: { size?: number; className?: string }) => ReactNode;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <motion.button
      onClick={onClick}
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.97 }}
      transition={SNAPPY}
      className="tile flex flex-col items-start gap-1 p-3 text-left"
    >
      <span className="text-accent">
        <Icon size={16} />
      </span>
      <span className="text-[18px] font-semibold leading-none text-ink tabular-nums">{count}</span>
      <span className="text-[11px] text-ink-soft">{label}</span>
    </motion.button>
  );
}

/**
 * The command centre. Answers, in order: what needs me, what finished while I was away, where was
 * I, and what is this app — then gets out of the way.
 *
 * Everything here is composed from data other pages already own (see lib/home/useHomeFeed.ts), so
 * Home can't drift from the truth: if a run is errored on the Agent page it's errored here too.
 */
export function HomePanel() {
  const qc = useQueryClient();
  const feed = useHomeFeed();
  const go = useUI((s) => s.setActiveView);

  /** Open a chat by id — the same path the history dropdown uses. */
  const openChat = async (id: string) => {
    try {
      const msgs = await getJSON<{ id: string; role: string; content: string }[]>(
        `/api/m/chat/sessions/${id}/messages`,
      );
      useChat.getState().loadSession(
        id,
        msgs.map((m) => ({ id: m.id, role: m.role === "user" ? "user" : "assistant", content: m.content })),
      );
    } catch {
      /* session vanished — still land on Chat */
    }
    go("chat");
  };

  const dismissNotifs = async () => {
    await fetch(`${API_BASE}/api/kernel/notifications/read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    }).catch(() => {});
    qc.invalidateQueries({ queryKey: ["notifications"] });
  };

  const { needsYou, away, resume, counts, live } = feed;
  const needsCount =
    needsYou.stuckRuns.length + needsYou.stuckResearch.length + needsYou.dueReminders.length + needsYou.unread.length;
  const awayCount = away.finishedRuns.length + away.taskResults.length;

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={HomeIcon} title="Home" subtitle="Everything, in one place" />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
          {/* ── greeting ─────────────────────────────────────────────── */}
          <div className="flex items-center gap-4">
            <span
              className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-white shadow-[var(--shadow-soft)]"
              style={{ background: "var(--bubble-user)" }}
            >
              <GildMark size={30} />
            </span>
            <div className="min-w-0">
              <h2 className="text-xl font-semibold text-ink">
                {feed.firstRun ? "Welcome to GILD" : `${timeGreeting()} — welcome back`}
              </h2>
              <p className="mt-0.5 text-[13px] text-ink-soft">
                {feed.firstRun
                  ? "Your local, private AI workspace. Nothing leaves this machine."
                  : feed.lastSeen
                    ? `Last here ${ago(feed.lastSeen)}.${needsCount ? ` ${needsCount} thing${needsCount === 1 ? "" : "s"} need you.` : awayCount ? ` ${awayCount} finished while you were away.` : " Nothing needs you."}`
                    : "Pick up where you left off."}
              </p>
            </div>
          </div>

          {/* ── first run: a real starting point, not eight empty cards ── */}
          {feed.firstRun ? (
            <Section title="Start here">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Card icon={ChatIcon} title="Start a conversation" sub="Chat with a local model" onClick={() => go("chat")} />
                <Card icon={DocsIcon} title="Bring in your documents" sub="Import files and ask questions about them" onClick={() => go("documents")} />
                <Card icon={AgentIcon} title="Give the agent a task" sub="It uses tools and asks before anything risky" onClick={() => go("agent")} />
                <Card icon={MemoryIcon} title="Tell GILD about you" sub="Things it should remember" onClick={() => go("memory")} />
              </div>
            </Section>
          ) : (
            <>
              {/* ── needs you ─────────────────────────────────────────── */}
              {needsCount > 0 && (
                <Section title="Needs you" hint={`${needsCount}`}>
                  <div className="space-y-2">
                    {needsYou.unread.slice(0, 3).map((n) => (
                      <Card
                        key={n.id}
                        icon={Bell}
                        tone="warn"
                        title={n.title}
                        sub={n.body?.slice(0, 120) || ago(n.created_at)}
                        action="dismiss"
                        onClick={dismissNotifs}
                      />
                    ))}
                    {needsYou.stuckRuns.slice(0, 3).map((r) => (
                      <Card
                        key={r.id}
                        icon={AlertIcon}
                        tone="danger"
                        title={r.title || r.prompt.slice(0, 60)}
                        sub={`Agent run ${r.status} · ${ago(r.updated_at)}`}
                        action="open"
                        onClick={() => go("agent")}
                      />
                    ))}
                    {needsYou.stuckResearch.slice(0, 2).map((r) => (
                      <Card
                        key={r.id}
                        icon={ResearchIcon}
                        tone="danger"
                        title={r.title}
                        sub={`Research ${r.status} — can be resumed`}
                        action="resume"
                        onClick={() => go("chat")}
                      />
                    ))}
                    {needsYou.dueReminders.slice(0, 3).map((d) => (
                      <Card
                        key={d.id}
                        icon={Bell}
                        tone="warn"
                        title={d.title || "Untitled note"}
                        sub="Reminder is due"
                        action="open"
                        onClick={() => go("documents")}
                      />
                    ))}
                    <MoreRow
                      n={
                        Math.max(0, needsYou.unread.length - 3) +
                        Math.max(0, needsYou.stuckRuns.length - 3) +
                        Math.max(0, needsYou.stuckResearch.length - 2) +
                        Math.max(0, needsYou.dueReminders.length - 3)
                      }
                      onClick={() => go("agent")}
                    />
                  </div>
                </Section>
              )}

              {/* ── while you were away ───────────────────────────────── */}
              {awayCount > 0 && (
                <Section title="While you were away" hint={feed.lastSeen ? `since ${ago(feed.lastSeen)}` : undefined}>
                  <div className="space-y-2">
                    {away.finishedRuns.slice(0, 4).map((r) => (
                      <Card
                        key={r.id}
                        icon={AgentIcon}
                        title={r.title || r.prompt.slice(0, 60)}
                        sub={r.answer?.slice(0, 120) || "Finished"}
                        action="read"
                        onClick={() => go("agent")}
                      />
                    ))}
                    {away.taskResults.slice(0, 3).map((t) => (
                      <Card
                        key={t.id}
                        icon={TasksIcon}
                        title={t.title}
                        sub={t.last_result?.slice(0, 120)}
                        action="open"
                        onClick={() => go("agent")}
                      />
                    ))}
                    <MoreRow
                      n={Math.max(0, away.finishedRuns.length - 4) + Math.max(0, away.taskResults.length - 3)}
                      onClick={() => go("agent")}
                    />
                  </div>
                </Section>
              )}

              {/* ── jump back in ──────────────────────────────────────── */}
              {(resume.chat || resume.doc || resume.research) && (
                <Section title="Jump back in">
                  <div className="space-y-2">
                    {resume.chat && (
                      <Card
                        icon={ChatIcon}
                        title={resume.chat.title || "Untitled chat"}
                        sub={`Chat · ${ago(resume.chat.created_at)}`}
                        action="resume"
                        onClick={() => openChat(resume.chat!.id)}
                      />
                    )}
                    {resume.doc && (
                      <Card
                        icon={DocsIcon}
                        title={resume.doc.title || "Untitled"}
                        sub={`Document · ${ago(resume.doc.updated_at)}`}
                        action="open"
                        onClick={() => go("documents")}
                      />
                    )}
                    {resume.research && (
                      <Card
                        icon={ResearchIcon}
                        title={resume.research.title}
                        sub={`Research · ${resume.research.turns} question${resume.research.turns === 1 ? "" : "s"}`}
                        action="open"
                        onClick={() => go("chat")}
                      />
                    )}
                  </div>
                </Section>
              )}
            </>
          )}

          {/* ── right now (only when something is actually happening) ─── */}
          {live.length > 0 && (
            <Section title="Right now">
              <div className="space-y-2">
                {live.map((a) => (
                  <div key={a.id} className="tile flex items-center gap-3 p-2.5">
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: "var(--accent)" }} />
                      <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: "var(--accent)" }} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{a.label}</span>
                    <span className="shrink-0 text-[11px] text-ink-soft">{a.model ?? a.kind}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* ── at a glance ───────────────────────────────────────────── */}
          {!feed.firstRun && (
            <Section title="Your workspace">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <StatTile icon={ChatIcon} label="chats" count={counts.chats} onClick={() => go("chat")} />
                <StatTile icon={DocsIcon} label="documents" count={counts.docs} onClick={() => go("documents")} />
                <StatTile icon={MemoryIcon} label="memories" count={counts.memories} onClick={() => go("memory")} />
                <StatTile icon={AgentIcon} label="agent runs" count={counts.runs} onClick={() => go("agent")} />
                <StatTile icon={ResearchIcon} label="research threads" count={counts.research} onClick={() => go("chat")} />
                <StatTile icon={TasksIcon} label="schedules" count={counts.schedules} onClick={() => go("agent")} />
              </div>
            </Section>
          )}

          {/* Quiet, honest footer state rather than a spinner over the whole page. */}
          {feed.loading && (
            <p className="flex items-center gap-1.5 px-0.5 text-[11px] text-ink-soft/60">
              <Refresh size={11} /> Catching up…
            </p>
          )}
          {!feed.loading && !feed.firstRun && needsCount === 0 && awayCount === 0 && (
            <div className="tile flex items-center gap-3 p-3">
              <Play size={14} className="shrink-0 text-accent" />
              <span className="text-[12.5px] text-ink-soft">
                All clear — nothing waiting. Start something new whenever you like.
              </span>
              <GlassButton onClick={() => go("chat")} className="ml-auto h-8 shrink-0 px-3 text-xs">
                New chat
              </GlassButton>
            </div>
          )}
        </div>
      </div>
    </GlassPanel>
  );
}
