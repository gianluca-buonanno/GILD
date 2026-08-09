"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { MicButton } from "@/components/chat/MicButton";
import { GlassButton } from "@/components/glass/GlassButton";
import { Close } from "@/components/icons";
import { IconButton } from "@/components/shell/IconButton";
import { getJSON, postJSON } from "@/lib/api";

type Todo = { id: string; text: string; done: boolean };

/**
 * A plain checklist — the one part of the old Tasks tab with no AI in it.
 *
 * Kept rather than folded into runs or notes: a to-do is something YOU will do, whereas a run or a
 * schedule is something GILD does. Collapsing those together would have made both worse.
 */
export function AgentTodos() {
  const qc = useQueryClient();
  const { data: todos = [] } = useQuery({
    queryKey: ["todos"],
    queryFn: () => getJSON<Todo[]>("/api/m/tasks/todos"),
  });
  const [text, setText] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["todos"] });

  const add = async () => {
    if (!text.trim()) return;
    await postJSON("/api/m/tasks/todos/create", { text });
    setText("");
    refresh();
  };

  const open = todos.filter((t) => !t.done);
  const done = todos.filter((t) => t.done);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft/70">
          To-do{open.length ? ` · ${open.length}` : ""}
        </h2>
      </div>
      <div className="tile flex items-center gap-2 p-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Something for you to do…"
          className="flex-1 bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-ink-soft/60"
        />
        <MicButton size={9} onText={(t) => setText((p) => (p ? `${p} ${t}` : t))} />
        <GlassButton accent onClick={add} disabled={!text.trim()} className="h-8 px-3 text-xs">
          Add
        </GlassButton>
      </div>

      {[...open, ...done].map((t) => (
        <div key={t.id} className="tile flex items-center gap-2 p-2.5 text-sm">
          <input
            type="checkbox"
            checked={t.done}
            onChange={(e) => postJSON("/api/m/tasks/todos/toggle", { id: t.id, done: e.target.checked }).then(refresh)}
            className="h-4 w-4 accent-[var(--accent)]"
            aria-label={t.done ? "Mark as not done" : "Mark as done"}
          />
          <span className={t.done ? "flex-1 text-ink-soft line-through" : "flex-1 text-ink"}>{t.text}</span>
          <IconButton onClick={() => postJSON("/api/m/tasks/todos/delete", { id: t.id }).then(refresh)} aria-label="Delete to-do">
            <Close size={13} />
          </IconButton>
        </div>
      ))}
      {todos.length === 0 && <p className="px-1 py-2 text-center text-xs text-ink-soft">Nothing on the list.</p>}
    </div>
  );
}
