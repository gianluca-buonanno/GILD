"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { getJSON, postJSON } from "@/lib/api";

type Detector = { name: string; label: string; enabled: boolean };
type RedactEvent = { id: number; ts: string; host: string; mode: string; items: { type: string; label: string; count: number }[] };
type Redact = { enabled: boolean; mode: string; detectors: Detector[]; terms: string[]; recent: RedactEvent[] };
type TestResult = { detections: { type: string; label: string; value: string }[]; redacted: string };

const btn =
  "rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1 text-[12px] text-ink transition-colors hover:bg-[var(--accent-soft)] disabled:opacity-50";

export function SystemPrivacy() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["redact"], queryFn: () => getJSON<Redact>("/api/kernel/redact"), refetchInterval: 5000 });
  const [term, setTerm] = useState("");
  const [testText, setTestText] = useState("Ping me at jane.doe@example.com or 415-555-0142. Key: sk-ABCD1234EFGH5678IJKL.");
  const [test, setTest] = useState<TestResult | null>(null);

  const save = async (patch: object) => {
    await postJSON("/api/kernel/redact", patch);
    await qc.invalidateQueries({ queryKey: ["redact"] });
  };
  const runTest = async () => setTest(await postJSON<TestResult>("/api/kernel/redact/test", { text: testText }));
  const addTerm = async () => {
    const t = term.trim();
    if (!t || !data) return;
    setTerm("");
    await save({ terms: [...data.terms, t] });
  };

  const on = !!data?.enabled;

  return (
    <div className="space-y-4">
      {/* master */}
      <div className="tile p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink">Redaction firewall</div>
            <p className="mt-0.5 max-w-lg text-[12px] text-ink-soft">
              Scrubs personal data from anything leaving this machine — web search, remote models, ntfy — at the same
              boundary as the offline switch. Local (Ollama) traffic is never touched.
            </p>
          </div>
          <button
            role="switch"
            aria-checked={on}
            onClick={() => save({ enabled: !on })}
            className="relative h-[24px] w-[44px] shrink-0 rounded-full transition-colors"
            style={{ background: on ? "var(--ok)" : "var(--glass-stroke)" }}
          >
            <span className="absolute top-[2px] h-[20px] w-[20px] rounded-full bg-white shadow transition-all" style={{ left: on ? "22px" : "2px" }} />
          </button>
        </div>
        <div className="mt-3 flex items-center gap-2 text-[12px]">
          <span className="text-ink-soft">When it finds data:</span>
          <div className="flex rounded-lg border border-[var(--glass-stroke)] p-0.5" style={{ background: "var(--glass-fill-strong)" }}>
            {(["redact", "block"] as const).map((m) => (
              <button
                key={m}
                onClick={() => save({ mode: m })}
                className="rounded-md px-2.5 py-1 capitalize"
                style={data?.mode === m ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text-secondary)" }}
              >
                {m === "redact" ? "Redact it" : "Block the request"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* detectors */}
      <div className="tile p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Detect</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {data?.detectors.map((d) => (
            <label key={d.name} className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={d.enabled} onChange={(e) => save({ detectors: { [d.name]: e.target.checked } })} />
              {d.label}
            </label>
          ))}
        </div>
      </div>

      {/* custom terms */}
      <div className="tile p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
          Always redact (your own terms)
        </div>
        <div className="flex flex-wrap gap-1.5">
          {data?.terms.map((t) => (
            <span key={t} className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px]" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
              {t}
              <button onClick={() => save({ terms: data.terms.filter((x) => x !== t) })} className="text-ink-soft hover:text-ink" aria-label="Remove">
                ✕
              </button>
            </span>
          ))}
          {data && data.terms.length === 0 && <span className="text-[12px] text-ink-soft">e.g. your name, address, employer, project codenames…</span>}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addTerm()}
            placeholder="Add a term to always redact…"
            className="min-w-0 flex-1 rounded-lg border border-[var(--glass-stroke)] px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-soft/60"
            style={{ background: "var(--glass-fill-strong)" }}
          />
          <button onClick={addTerm} className={btn}>Add</button>
        </div>
      </div>

      {/* test */}
      <div className="tile p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">Try it</div>
        <textarea
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
          rows={2}
          className="w-full resize-none rounded-lg border border-[var(--glass-stroke)] px-3 py-2 text-[13px] text-ink outline-none"
          style={{ background: "var(--glass-fill-strong)" }}
        />
        <div className="mt-2 flex items-center gap-2">
          <button onClick={runTest} className={btn}>Scan</button>
          {test && <span className="text-[12px] text-ink-soft">{test.detections.length} found</span>}
        </div>
        {test && (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {test.detections.map((d, i) => (
                <span key={i} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                  {d.label}: {d.value.length > 18 ? d.value.slice(0, 17) + "…" : d.value}
                </span>
              ))}
            </div>
            <div className="rounded-lg border border-[var(--glass-stroke)] p-2 text-[13px] text-ink" style={{ background: "var(--glass-fill-strong)" }}>
              {test.redacted}
            </div>
          </div>
        )}
      </div>

      {/* audit */}
      <div className="tile p-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-soft/70">
          Blocked at the boundary
        </div>
        {data && data.recent.length === 0 && (
          <div className="text-[12px] text-ink-soft">Nothing redacted yet. Turn it on, then use web search / a remote model.</div>
        )}
        {data?.recent.map((e) => (
          <div key={e.id} className="flex items-center gap-2 py-1.5 text-[13px]">
            <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase" style={{ background: e.mode === "block" ? "var(--danger-soft)" : "var(--accent-soft)", color: e.mode === "block" ? "var(--danger)" : "var(--accent)" }}>
              {e.mode === "block" ? "blocked" : "redacted"}
            </span>
            <span className="min-w-0 flex-1 truncate text-ink">
              {e.items.map((it) => `${it.count}× ${it.label}`).join(", ")}
            </span>
            <span className="shrink-0 text-[11px] text-ink-soft">→ {e.host}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
