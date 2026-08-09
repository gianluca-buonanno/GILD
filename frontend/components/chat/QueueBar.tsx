"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { ArrowDown, ArrowUp, Pause, Play, Queue as QueueIcon, Trash } from "@/components/icons";
import { SNAPPY } from "@/lib/motion";
import type { QueuedMsg } from "@/lib/streaming/useChatStream";

type Props = {
  queue: QueuedMsg[];
  paused: boolean;
  streaming: boolean;
  onRemove: (id: string) => void;
  onEdit: (id: string, text: string) => void;
  onMove: (id: string, dir: "up" | "down") => void;
  onClear: () => void;
  onPause: () => void;
  onResume: () => void;
};

function IconBtn({
  onClick,
  title,
  disabled,
  children,
}: {
  onClick: () => void;
  title: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-soft transition-colors enabled:hover:bg-[var(--accent-soft)] enabled:hover:text-ink disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function Row({
  item,
  index,
  total,
  next,
  onRemove,
  onEdit,
  onMove,
}: {
  item: QueuedMsg;
  index: number;
  total: number;
  next: boolean;
  onRemove: (id: string) => void;
  onEdit: (id: string, text: string) => void;
  onMove: (id: string, dir: "up" | "down") => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== item.text) onEdit(item.id, draft);
    else setDraft(item.text);
  };

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={SNAPPY}
      className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[var(--accent-soft)]"
    >
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold"
        style={
          next
            ? { background: "var(--accent)", color: "var(--bg)" }
            : { background: "var(--accent-soft)", color: "var(--text-secondary)" }
        }
        title={next ? "Runs next" : `Position ${index + 1}`}
      >
        {index + 1}
      </span>
      {editing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") {
              setDraft(item.text);
              setEditing(false);
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-[var(--accent)] bg-transparent px-1.5 py-0.5 text-[12.5px] text-ink outline-none"
        />
      ) : (
        <button
          onClick={() => setEditing(true)}
          title={`${item.text}\n\nClick to edit`}
          className="min-w-0 flex-1 truncate text-left text-[12.5px] text-ink"
        >
          {item.text}
        </button>
      )}
      <IconBtn onClick={() => onMove(item.id, "up")} title="Move up" disabled={index === 0}>
        <ArrowUp size={13} />
      </IconBtn>
      <IconBtn onClick={() => onMove(item.id, "down")} title="Move down" disabled={index === total - 1}>
        <ArrowDown size={13} />
      </IconBtn>
      <IconBtn onClick={() => onRemove(item.id)} title="Remove from queue">
        <Trash size={13} />
      </IconBtn>
    </motion.li>
  );
}

/**
 * The message queue, shown whenever anything is stacked up — idle or mid-answer. Each entry can
 * be reordered, edited in place or dropped, and the whole queue can be paused so several messages
 * can be staged before the first one runs.
 */
export function QueueBar({
  queue,
  paused,
  streaming,
  onRemove,
  onEdit,
  onMove,
  onClear,
  onPause,
  onResume,
}: Props) {
  if (queue.length === 0) return null;
  const stateLabel = paused
    ? "paused"
    : streaming
      ? "runs after this answer"
      : "starting…";

  return (
    <div className="mb-2 rounded-xl border border-[var(--glass-stroke)] p-1.5" style={{ background: "var(--glass-fill)" }}>
      <div className="flex items-center gap-1.5 px-1 pb-1">
        <QueueIcon size={13} className="text-ink-soft" />
        <span className="text-[11px] font-medium text-ink">
          Queued · {queue.length}
        </span>
        <span className="text-[11px] text-ink-soft">— {stateLabel}</span>
        <span className="flex-1" />
        {paused ? (
          <IconBtn onClick={onResume} title="Resume the queue">
            <Play size={13} />
          </IconBtn>
        ) : (
          <IconBtn onClick={onPause} title="Pause the queue — stack more before anything runs">
            <Pause size={13} />
          </IconBtn>
        )}
        <IconBtn onClick={onClear} title="Clear the whole queue">
          <Trash size={13} />
        </IconBtn>
      </div>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto">
        <AnimatePresence initial={false}>
          {queue.map((q, i) => (
            <Row
              key={q.id}
              item={q}
              index={i}
              total={queue.length}
              next={i === 0 && !paused}
              onRemove={onRemove}
              onEdit={onEdit}
              onMove={onMove}
            />
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}
