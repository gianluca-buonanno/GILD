"use client";

import { motion } from "motion/react";
import { memo } from "react";

import { GildMark, type MarkState } from "@/components/brand/GildMark";
import { cn } from "@/lib/cn";
import { bubbleIn } from "@/lib/motion";
import type { ChatMessage } from "@/lib/streaming/useChatStream";

import { CopyButton } from "./CopyButton";
import { Markdown } from "./Markdown";

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="h-2 w-2 rounded-full"
          style={{ background: "var(--accent)" }}
          animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
          transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }}
        />
      ))}
    </span>
  );
}

function Caret() {
  return (
    <motion.span
      className="ml-0.5 inline-block h-4 w-[2px] translate-y-[3px] rounded-full align-middle"
      style={{ background: "var(--accent)" }}
      animate={{ opacity: [1, 0, 1] }}
      transition={{ duration: 0.9, repeat: Infinity }}
    />
  );
}

type Props = { m: ChatMessage; streaming?: boolean; state?: MarkState };

function MessageBubbleBase({ m, streaming, state = "idle" }: Props) {
  const isUser = m.role === "user";

  return (
    <motion.div
      variants={bubbleIn}
      initial="hidden"
      animate="show"
      className={cn("group flex w-full items-start gap-2.5", isUser ? "justify-end" : "justify-start")}
    >
      {/* the termling speaks: an emoting avatar on every response (thinks/builds while streaming) */}
      {!isUser && (
        <span
          className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl text-white shadow-[var(--shadow-soft)]"
          style={{ background: "var(--bubble-user)" }}
          aria-hidden="true"
        >
          <GildMark size={20} state={streaming ? state : "idle"} />
        </span>
      )}
      <div className={cn("flex max-w-[80%] flex-col gap-1", isUser ? "items-end" : "items-start")}>
        <div
          className={cn(
            "rounded-3xl px-4 py-3 text-[15px] leading-relaxed shadow-[var(--shadow-soft)]",
            isUser ? "rounded-br-md text-white" : "rounded-bl-md border text-ink",
          )}
          style={
            isUser
              ? { background: "var(--bubble-user)" }
              : { background: "var(--bubble-ai)", borderColor: "var(--bubble-ai-stroke)" }
          }
        >
          {isUser ? (
            <p className="whitespace-pre-wrap break-words">{m.content}</p>
          ) : m.content ? (
            <>
              <Markdown content={m.content} />
              {streaming && <Caret />}
            </>
          ) : (
            <TypingDots />
          )}
        </div>
        {/* Copy the finished answer verbatim. Hover-revealed on pointer devices, always shown
            where hover doesn't exist, and revealed by keyboard focus. */}
        {!isUser && !streaming && !!m.content && (
          <div className="pl-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <CopyButton text={m.content} />
          </div>
        )}
      </div>
    </motion.div>
  );
}

// Memoized streaming leaf: only the bubble whose content or emote-state changed re-renders.
export const MessageBubble = memo(
  MessageBubbleBase,
  (a, b) =>
    a.m.id === b.m.id &&
    a.m.content === b.m.content &&
    a.streaming === b.streaming &&
    a.state === b.state,
);
