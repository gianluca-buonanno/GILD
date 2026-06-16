"use client";

import { useEffect, useState } from "react";

import { useChatModel } from "@/lib/useChatModel";

export function ModelPicker() {
  const { model, installed, setModel, ready } = useChatModel();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <span className="text-[11px] text-ink-soft">…</span>;
  }

  if (ready && installed.length === 0) {
    return (
      <span
        className="rounded-full px-2.5 py-1 text-[11px] text-ink"
        style={{ background: "var(--accent-soft)" }}
      >
        No models — pull one in Cookbook
      </span>
    );
  }

  // Ensure the current value always has a matching <option> (avoids a blank flash on first load).
  const optionList = installed.some((m) => m.id === model)
    ? installed
    : [{ id: model, name: model, classification: "", gpu_layers: 0, ctx: null }, ...installed];

  return (
    <div className="relative">
      <select
        aria-label="Chat model"
        value={model}
        onChange={(e) => setModel(e.target.value)}
        className="appearance-none rounded-full border border-[var(--glass-stroke)] py-1 pl-3 pr-7 text-[12px] font-medium text-ink outline-none"
        style={{ background: "var(--glass-fill-strong)" }}
      >
        {optionList.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.role === "default" ? "  ★" : ""}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-ink-soft">
        ▾
      </span>
    </div>
  );
}
