"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";

import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import {
  Copy,
  Eye,
  Globe,
  Home as HomeIcon,
  Info,
  Memory as MemoryIcon,
  Mic,
  Palette,
  Settings as SettingsIcon,
  Shield,
  Speaker,
  System as SystemIcon,
} from "@/components/icons";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { ThemeEditor } from "@/components/theme/ThemeEditor";
import { getJSON, postJSON } from "@/lib/api";
import { SNAPPY } from "@/lib/motion";
import { useChatModel } from "@/lib/useChatModel";
import type { MicDevice } from "@/lib/voice/audio";
import { listMics } from "@/lib/voice/audio";
import type { VoiceStatus } from "@/lib/voice/stt";
import { useChat } from "@/store/chat";
import { type StartupPage, usePrefs } from "@/store/prefs";
import { useTheme } from "@/store/theme";
import { useUI } from "@/store/ui";

type SectionId = "theme" | "deployment" | "defaults" | "speech" | "accessibility" | "startup" | "data" | "about";

const SECTIONS: { id: SectionId; label: string; Icon: (p: { size?: number; className?: string }) => ReactNode }[] = [
  { id: "theme", label: "Theme", Icon: Palette },
  { id: "deployment", label: "Deployment", Icon: Globe },
  { id: "defaults", label: "Defaults", Icon: MemoryIcon },
  { id: "speech", label: "Speech & vision", Icon: Mic },
  { id: "accessibility", label: "Accessibility", Icon: Eye },
  { id: "startup", label: "Startup & runtime", Icon: HomeIcon },
  { id: "data", label: "Data", Icon: SystemIcon },
  { id: "about", label: "About", Icon: Info },
];

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.max(0, n / 1e6).toFixed(1)} MB`);

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline gap-2 px-0.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">{title}</h3>
        {hint && <span className="text-[11px] text-ink-soft/50">{hint}</span>}
      </div>
      <div className="rounded-xl border border-[var(--glass-stroke)] px-3 py-1" style={{ background: "var(--glass-fill-strong)" }}>
        {children}
      </div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block text-[13px] text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-[11px] leading-snug text-ink-soft">{hint}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </label>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (b: boolean) => void; label: string }) {
  return (
    <button
      onClick={() => onChange(!on)}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className="relative h-5 w-9 shrink-0 rounded-full border transition-colors"
      style={{ background: on ? "var(--accent)" : "transparent", borderColor: on ? "var(--accent)" : "var(--glass-stroke)" }}
    >
      <span
        className="absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all"
        style={{ left: on ? 18 : 2, background: on ? "#fff" : "var(--text-secondary)" }}
      />
    </button>
  );
}

const selectCls =
  "rounded-lg border border-[var(--glass-stroke)] px-2 py-1 text-[12px] text-ink outline-none";

/** A read-only path with a copy button — Settings shows where your data is, it doesn't move it. */
function PathRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Row label={label}>
      <code className="max-w-[320px] truncate rounded-md px-1.5 py-0.5 text-[11px] text-ink-soft" style={{ background: "var(--code-surface)" }}>
        {value}
      </code>
      <button
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          });
        }}
        title="Copy path"
        aria-label={`Copy ${label} path`}
        className="grid h-7 w-7 place-items-center rounded-lg text-ink-soft hover:bg-[var(--accent-soft)] hover:text-ink"
      >
        <Copy size={13} />
      </button>
      {copied && <span className="text-[11px]" style={{ color: "var(--accent)" }}>copied</span>}
    </Row>
  );
}

/**
 * Settings — persistent preferences that change how GILD behaves for you.
 *
 * The dividing line with System: System is for observing and operating THIS MACHINE (live
 * telemetry, model inventory, downloads, the redaction log, one-off actions). Settings is for
 * preferences that persist. Nothing appears in both — a setting with two homes is a bug, which is
 * why the offline switch moved here and left System's Control tab entirely.
 */
export function SettingsPanel() {
  const qc = useQueryClient();
  const [section, setSection] = useState<SectionId>("theme");

  const prefs = usePrefs();
  const go = useUI((s) => s.setActiveView);
  const cursorFx = useTheme((s) => s.cursorFx);
  const setCursorFx = useTheme((s) => s.setCursorFx);
  const clickFx = useTheme((s) => s.clickFx);
  const setClickFx = useTheme((s) => s.setClickFx);

  const { model, installed, setModel } = useChatModel();
  const personaId = useChat((s) => s.personaId);
  const setPersona = useChat((s) => s.setPersona);
  const remember = useChat((s) => s.remember);
  const setRemember = useChat((s) => s.setRemember);

  const { data: net } = useQuery({ queryKey: ["network"], queryFn: () => getJSON<{ offline: boolean }>("/api/kernel/network") });
  const { data: about } = useQuery({ queryKey: ["about"], queryFn: () => getJSON<AboutResp>("/api/kernel/about") });
  const { data: personas = [] } = useQuery({
    queryKey: ["chat-personas"],
    queryFn: () => getJSON<{ id: string; label: string }[]>("/api/m/chat/personas"),
  });
  const { data: voice } = useQuery({ queryKey: ["voice-status"], queryFn: () => getJSON<VoiceStatus>("/api/m/voice/status") });
  const { data: visionModels = [] } = useQuery({
    queryKey: ["vision-models"],
    queryFn: () => getJSON<{ id: string; name: string }[]>("/api/m/vision/models"),
  });
  const { data: visionPref } = useQuery({
    queryKey: ["vision-preference"],
    queryFn: () => getJSON<{ model: string | null }>("/api/m/vision/preference"),
  });
  const { data: control } = useQuery({
    queryKey: ["system-control"],
    queryFn: () => getJSON<{ offline: boolean; keep_alive: string }>("/api/m/system/control"),
  });

  // Microphone labels are only readable once mic permission has been granted; before that the list
  // is still usable, just generically named.
  const [mics, setMics] = useState<MicDevice[]>([]);
  useEffect(() => {
    void listMics().then(setMics);
  }, []);

  // Browser TTS voices arrive asynchronously and only after the engine warms up.
  const [ttsVoices, setTtsVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const load = () => setTtsVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const setOffline = async (offline: boolean) => {
    await postJSON("/api/kernel/network", { offline });
    qc.invalidateQueries({ queryKey: ["network"] });
    qc.invalidateQueries({ queryKey: ["capabilities"] });
    qc.invalidateQueries({ queryKey: ["system-control"] });
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={SettingsIcon} title="Settings" subtitle="Preferences · this machine" />

      <div className="flex min-h-0 flex-1">
        {/* ── section rail ─────────────────────────────────────────── */}
        <aside className="hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--glass-stroke)] p-2 sm:flex">
          {SECTIONS.map(({ id, label, Icon }) => {
            const on = section === id;
            return (
              <motion.button
                key={id}
                onClick={() => setSection(id)}
                whileHover={{ x: 2 }}
                transition={SNAPPY}
                className="relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-ink"
              >
                {on && (
                  <motion.span
                    layoutId="settings-pill"
                    transition={SNAPPY}
                    className="absolute inset-0 rounded-xl border border-[var(--glass-stroke)]"
                    style={{ background: "var(--accent-soft)" }}
                  />
                )}
                <span className="relative z-10 text-accent">
                  <Icon size={15} />
                </span>
                <span className="relative z-10">{label}</span>
              </motion.button>
            );
          })}
        </aside>

        {/* ── section body ─────────────────────────────────────────── */}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
          <div className="mx-auto max-w-2xl space-y-4">
            {section === "theme" && <ThemeEditor />}

            {section === "deployment" && (
              <>
                <Card title="Deployment" hint="how this machine reaches the outside world">
                  <Row
                    label={net?.offline ? "Local only" : "Local + network"}
                    hint={
                      net?.offline
                        ? "Everything runs on this machine. Anything needing the internet (Deep Research, model downloads) is blocked."
                        : "Models and your data stay local; features that need the internet — Deep Research, downloading models — are allowed."
                    }
                  >
                    <Toggle on={!net?.offline} onChange={(on) => void setOffline(!on)} label="Allow network access" />
                  </Row>
                </Card>
                <p className="px-1 text-[11.5px] leading-relaxed text-ink-soft/70">
                  The hold-to-lock switch was removed — it could leave the mode frozen with no way back. Egress
                  filtering and the redaction firewall live in{" "}
                  <button onClick={() => go("system")} className="underline hover:text-ink" style={{ color: "var(--accent)" }}>
                    System → Privacy
                  </button>
                  .
                </p>
              </>
            )}

            {section === "defaults" && (
              <Card title="New conversations" hint="what a fresh chat starts with">
                <Row label="Model" hint="Override per chat from the chat controls.">
                  <select value={model} onChange={(e) => setModel(e.target.value)} className={selectCls} style={{ background: "var(--glass-fill-strong)" }} aria-label="Default model">
                    {installed.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </Row>
                <Row label="Persona">
                  <select
                    value={personaId ?? "persona-default"}
                    onChange={(e) => setPersona(e.target.value)}
                    className={selectCls}
                    style={{ background: "var(--glass-fill-strong)" }}
                    aria-label="Default persona"
                  >
                    {personas.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </Row>
                <Row label="Memory-aware chat" hint="Recall relevant memories, and learn new facts as you talk.">
                  <Toggle on={remember} onChange={setRemember} label="Memory-aware chat" />
                </Row>
              </Card>
            )}

            {section === "speech" && (
              <>
                <Card title="Speech to text" hint="local Whisper — audio never leaves this machine">
                  {voice?.installed ? (
                    <Row label="Model" hint="Bigger is more accurate but slower.">
                      <select
                        value={voice.model}
                        onChange={async (e) => {
                          await postJSON("/api/m/voice/model", { model: e.target.value });
                          qc.invalidateQueries({ queryKey: ["voice-status"] });
                        }}
                        className={selectCls}
                        style={{ background: "var(--glass-fill-strong)" }}
                        aria-label="Whisper model"
                      >
                        {voice.models.map((m) => (
                          <option key={m.id} value={m.id}>{m.label}</option>
                        ))}
                      </select>
                    </Row>
                  ) : (
                    <Row label="Not installed" hint="Add faster-whisper to the backend to enable dictation and capture." >
                      <span />
                    </Row>
                  )}
                </Card>

                <Card
                  title="Microphone"
                  hint="the system default is often an input that records silence — set it explicitly if capture comes back empty"
                >
                  <Row label="Input device">
                    <select
                      value={prefs.micDeviceId}
                      onChange={(e) => prefs.setMicDeviceId(e.target.value)}
                      className={`${selectCls} max-w-[240px]`}
                      style={{ background: "var(--glass-fill-strong)" }}
                      aria-label="Microphone"
                    >
                      <option value="">System default</option>
                      {mics.map((m) => (
                        <option key={m.deviceId} value={m.deviceId}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                </Card>

                <Card title="Spoken replies" hint="uses your OS voices — nothing is sent to a cloud">
                  <Row label="Voice">
                    <select
                      value={prefs.ttsVoiceURI}
                      onChange={(e) => prefs.setTtsVoiceURI(e.target.value)}
                      className={`${selectCls} max-w-[240px]`}
                      style={{ background: "var(--glass-fill-strong)" }}
                      aria-label="Spoken reply voice"
                    >
                      <option value="">Best available (automatic)</option>
                      {ttsVoices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} {v.localService ? "" : "· online"}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <Row label={`Speed · ${prefs.ttsRate.toFixed(2)}×`}>
                    <input
                      type="range"
                      min={0.5}
                      max={1.6}
                      step={0.02}
                      value={prefs.ttsRate}
                      onChange={(e) => prefs.setTtsRate(Number(e.target.value))}
                      className="h-1.5 w-36 cursor-pointer accent-[var(--accent)]"
                      aria-label="Speech rate"
                    />
                  </Row>
                </Card>

                <Card title="Vision" hint="shared by Screen Sage and Workspace OCR">
                  {visionModels.length > 0 ? (
                    <Row label="Model">
                      <select
                        value={visionPref?.model ?? visionModels[0]?.id ?? ""}
                        onChange={async (e) => {
                          await postJSON("/api/m/vision/preference", { model: e.target.value });
                          qc.invalidateQueries({ queryKey: ["vision-preference"] });
                        }}
                        className={selectCls}
                        style={{ background: "var(--glass-fill-strong)" }}
                        aria-label="Vision model"
                      >
                        {visionModels.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                    </Row>
                  ) : (
                    <Row label="No vision model installed" hint="Pull one from System → Get Models (qwen2.5-vl is recommended).">
                      <span />
                    </Row>
                  )}
                </Card>
              </>
            )}

            {section === "accessibility" && (
              <>
                <Card title="Motion & transparency" hint="applies to every theme">
                  <Row label="Reduce motion" hint="Freezes animated wallpapers and shortens transitions.">
                    <Toggle on={prefs.reduceMotion} onChange={prefs.setReduceMotion} label="Reduce motion" />
                  </Row>
                  <Row label="Reduce transparency" hint="Solid panels instead of frosted glass.">
                    <Toggle on={prefs.reduceTransparency} onChange={prefs.setReduceTransparency} label="Reduce transparency" />
                  </Row>
                </Card>
                <Card title="Wallpaper interaction">
                  <Row label="Follow the cursor">
                    <Toggle on={cursorFx} onChange={setCursorFx} label="Cursor follow" />
                  </Row>
                  <Row label="React to clicks">
                    <Toggle on={clickFx} onChange={setClickFx} label="Click effects" />
                  </Row>
                </Card>
                <p className="px-1 text-[11.5px] leading-relaxed text-ink-soft/70">
                  These used to be per-theme, which meant switching theme could quietly turn them back off. They now
                  apply across every theme and override whatever a theme asks for.
                </p>
              </>
            )}

            {section === "startup" && (
              <>
                <Card title="Startup">
                  <Row label="Open GILD on">
                    <select
                      value={prefs.startupPage}
                      onChange={(e) => prefs.setStartupPage(e.target.value as StartupPage)}
                      className={selectCls}
                      style={{ background: "var(--glass-fill-strong)" }}
                      aria-label="Startup page"
                    >
                      <option value="home">Home</option>
                      <option value="chat">Chat</option>
                      <option value="last">Wherever I left off</option>
                    </select>
                  </Row>
                </Card>
                <Card title="Runtime" hint="how long models stay in VRAM">
                  <Row label="Keep models loaded" hint="Longer means faster follow-ups; shorter frees VRAM sooner.">
                    <select
                      value={control?.keep_alive ?? "15m"}
                      onChange={async (e) => {
                        await postJSON("/api/m/system/control", { keep_alive: e.target.value });
                        qc.invalidateQueries({ queryKey: ["system-control"] });
                      }}
                      className={selectCls}
                      style={{ background: "var(--glass-fill-strong)" }}
                      aria-label="Keep models loaded"
                    >
                      <option value="0">until idle</option>
                      <option value="5m">5 minutes</option>
                      <option value="15m">15 minutes</option>
                      <option value="30m">30 minutes</option>
                      <option value="1h">1 hour</option>
                    </select>
                  </Row>
                  <Row label="Free VRAM now" hint="Unloading happens in System, alongside the live model list.">
                    <GlassButton onClick={() => go("system")} className="h-8 px-3 text-xs">
                      Open System
                    </GlassButton>
                  </Row>
                </Card>
              </>
            )}

            {section === "data" && (
              <>
                <Card title="Where your data lives" hint="one portable folder — deleting it fully resets GILD">
                  {about ? (
                    <>
                      <PathRow label="GILD home" value={about.paths.home} />
                      <PathRow label="Database" value={about.paths.database} />
                      <PathRow label="Search index" value={about.paths.vectors} />
                      <PathRow label="Uploaded files" value={about.paths.blobs} />
                    </>
                  ) : (
                    <Row label="Reading…"><span /></Row>
                  )}
                </Card>
                {about && (
                  <Card title="Space used">
                    <Row label="Database"><span className="text-[12px] text-ink-soft tabular-nums">{mb(about.sizes.database)}</span></Row>
                    <Row label="Search index"><span className="text-[12px] text-ink-soft tabular-nums">{mb(about.sizes.vectors)}</span></Row>
                    <Row label="Uploaded files"><span className="text-[12px] text-ink-soft tabular-nums">{mb(about.sizes.blobs)}</span></Row>
                    <Row label="Total"><span className="text-[12px] font-medium text-ink tabular-nums">{mb(about.sizes.total)}</span></Row>
                  </Card>
                )}
                <p className="px-1 text-[11.5px] leading-relaxed text-ink-soft/70">
                  Export and reset aren&apos;t here yet — they&apos;re destructive, and copying the folder above does the
                  same job safely in the meantime.
                </p>
              </>
            )}

            {section === "about" && about && (
              <>
                <Card title="GILD">
                  <Row label="Version"><span className="text-[12px] text-ink-soft">{about.version}</span></Row>
                  <Row label="Mode"><span className="text-[12px] text-ink-soft">{about.offline ? "Local only" : "Local + network"}</span></Row>
                  <Row label="Modules"><span className="text-[12px] text-ink-soft tabular-nums">{about.modules.length}</span></Row>
                  <Row label="Agent tools"><span className="text-[12px] text-ink-soft tabular-nums">{about.tools}</span></Row>
                  <Row label="Model providers"><span className="text-[12px] text-ink-soft">{about.providers.join(", ") || "none"}</span></Row>
                </Card>
                <Card title="Loaded modules">
                  <div className="flex flex-wrap gap-1.5 py-2">
                    {about.modules.map((m) => (
                      <span key={m} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}>
                        {m}
                      </span>
                    ))}
                  </div>
                </Card>
                <div className="flex items-start gap-2 px-1 text-[11.5px] leading-relaxed text-ink-soft/70">
                  <Shield size={14} className="mt-0.5 shrink-0 text-accent" />
                  <span>
                    GILD runs entirely on this machine. Models, documents, memories and transcripts stay in the folder
                    shown under Data — nothing is uploaded, and nothing phones home.
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </GlassPanel>
  );
}

type AboutResp = {
  version: string;
  offline: boolean;
  modules: string[];
  tools: number;
  providers: string[];
  paths: { home: string; database: string; vectors: string; blobs: string; documents: string };
  sizes: { database: number; vectors: number; blobs: number; documents: number; total: number };
};
