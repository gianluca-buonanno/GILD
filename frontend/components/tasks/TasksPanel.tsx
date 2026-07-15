"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { GlassPanel } from "@/components/glass/GlassPanel";
import { Tasks as TasksIcon } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { PanelHeader } from "@/components/shell/PanelHeader";
import { getJSON, postJSON } from "@/lib/api";

type Todo = { id: string; text: string; done: boolean };
type STask = {
  id: string;
  title: string;
  prompt: string;
  trigger_kind: string;
  trigger_value: string;
  channel: string;
  enabled: boolean;
  mode: string;
  last_run: string | null;
  last_result: string;
};

export function TasksPanel() {
  const qc = useQueryClient();
  const { data: todos = [] } = useQuery({ queryKey: ["todos"], queryFn: () => getJSON<Todo[]>("/api/m/tasks/todos") });
  const { data: tasks = [] } = useQuery({ queryKey: ["stasks"], queryFn: () => getJSON<STask[]>("/api/m/tasks/tasks") });
  const [todoText, setTodoText] = useState("");
  const [form, setForm] = useState({ title: "", prompt: "", trigger_kind: "interval", trigger_value: "3600", channel: "browser", mode: "chat", auto_approve: false });

  const rTodos = () => qc.invalidateQueries({ queryKey: ["todos"] });
  const rTasks = () => qc.invalidateQueries({ queryKey: ["stasks"] });

  const addTodo = async () => {
    if (!todoText.trim()) return;
    await postJSON("/api/m/tasks/todos/create", { text: todoText });
    setTodoText("");
    rTodos();
  };
  const createTask = async () => {
    if (!form.title.trim() || !form.prompt.trim()) return;
    await postJSON("/api/m/tasks/tasks/create", form);
    setForm({ title: "", prompt: "", trigger_kind: "interval", trigger_value: "3600", channel: "browser", mode: "chat", auto_approve: false });
    rTasks();
  };

  return (
    <GlassPanel className="flex h-full flex-col overflow-hidden">
      <PanelHeader icon={TasksIcon} title="Tasks" subtitle="To-dos & scheduled AI tasks" />

      <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-2">
        {/* Todos */}
        <section className="space-y-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">To-do</h2>
          <div className="tile flex items-center gap-2 p-2">
            <input
              value={todoText}
              onChange={(e) => setTodoText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addTodo()}
              placeholder="Add a to-do…"
              className="flex-1 bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-ink-soft/60"
            />
            <MicButton size={9} onText={(t) => setTodoText((p) => (p ? `${p} ${t}` : t))} />
            <GlassButton accent onClick={addTodo} className="h-8 px-3 text-xs">Add</GlassButton>
          </div>
          {todos.map((t) => (
            <div key={t.id} className="tile flex items-center gap-2 p-2.5 text-sm">
              <input
                type="checkbox"
                checked={t.done}
                onChange={(e) => postJSON("/api/m/tasks/todos/toggle", { id: t.id, done: e.target.checked }).then(rTodos)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span className={t.done ? "flex-1 text-ink-soft line-through" : "flex-1 text-ink"}>{t.text}</span>
              <IconButton onClick={() => postJSON("/api/m/tasks/todos/delete", { id: t.id }).then(rTodos)} aria-label="Delete to-do">✕</IconButton>
            </div>
          ))}
          {todos.length === 0 && (
            <p className="px-1 py-2 text-center text-xs text-ink-soft">No to-dos yet — add one above.</p>
          )}
        </section>

        {/* Scheduled tasks */}
        <section className="space-y-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">Scheduled AI tasks</h2>
          <div className="tile space-y-2 p-3">
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title (e.g. Morning digest)" className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-soft/60" />
            <textarea value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} rows={2} placeholder="Prompt the model runs on schedule…" className="w-full resize-none bg-transparent text-sm text-ink outline-none placeholder:text-ink-soft/60" />
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
              <select value={form.trigger_kind} onChange={(e) => setForm({ ...form, trigger_kind: e.target.value })} className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink">
                <option value="interval">every N seconds</option>
                <option value="cron">cron</option>
              </select>
              <input value={form.trigger_value} onChange={(e) => setForm({ ...form, trigger_value: e.target.value })} placeholder={form.trigger_kind === "cron" ? "0 9 * * *" : "3600"} className="w-28 rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink" />
              <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} aria-label="Task mode" className="rounded-lg border border-[var(--glass-stroke)] bg-[var(--glass-fill-strong)] px-2 py-1 text-ink">
                <option value="chat">chat</option>
                <option value="agent">agent · tools</option>
              </select>
              {form.mode === "agent" && (
                <label className="flex items-center gap-1" title="Let the unattended agent run dangerous tools (file writes, shell). Off = read-only tools only.">
                  <input type="checkbox" checked={form.auto_approve} onChange={(e) => setForm({ ...form, auto_approve: e.target.checked })} className="accent-[var(--accent)]" />
                  auto-approve
                </label>
              )}
              <GlassButton accent onClick={createTask} className="ml-auto h-8 px-3 text-xs">Schedule</GlassButton>
            </div>
          </div>
          {tasks.map((t) => (
            <div key={t.id} className="tile space-y-1 p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-medium text-ink">{t.title}</span>
                {t.mode === "agent" && (
                  <span className="rounded-full px-1.5 py-0.5 text-[10px]" style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}>agent</span>
                )}
                <span className="text-[11px] text-ink-soft">{t.trigger_kind === "cron" ? `cron ${t.trigger_value}` : `every ${t.trigger_value}s`}</span>
                <button
                  onClick={() => postJSON("/api/m/tasks/tasks/update", { id: t.id, enabled: !t.enabled }).then(rTasks)}
                  className="ml-auto rounded-full px-2 py-0.5 text-[11px]"
                  style={{ background: t.enabled ? "var(--ok-soft)" : "var(--glass-fill-strong)", color: t.enabled ? "var(--ok)" : "var(--text-secondary)" }}
                >
                  {t.enabled ? "enabled" : "paused"}
                </button>
                <button onClick={() => postJSON("/api/m/tasks/tasks/run", { id: t.id }).then(rTasks)} className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--accent-soft)", color: "var(--text-primary)" }}>Run now</button>
                <IconButton onClick={() => postJSON("/api/m/tasks/tasks/delete", { id: t.id }).then(rTasks)} aria-label="Delete task">✕</IconButton>
              </div>
              {t.last_result && <p className="line-clamp-3 text-[12px] text-ink-soft">↳ {t.last_result}</p>}
            </div>
          ))}
          {tasks.length === 0 && (
            <p className="px-1 py-2 text-center text-xs text-ink-soft">No scheduled tasks yet.</p>
          )}
        </section>
      </div>
    </GlassPanel>
  );
}
