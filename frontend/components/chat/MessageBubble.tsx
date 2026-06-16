"use client";

import { motion } from "motion/react";
import { memo } from "react";

import { cn } from "@/lib/cn";
import { bubbleIn } from "@/lib/motion";
import type { ChatMessage } from "@/lib/streaming/useChatStream";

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

type Props = { m: ChatMessage; streaming?: boolean };

function MessageBubbleBase({ m, streaming }: Props) {
  const isUser = m.role === "user";

  return (
    <motion.div
      variants={bubbleIn}
      initial="hidden"
      animate="show"
      className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "max-w-[80%] rounded-3xl px-4 py-3 text-[15px] leading-relaxed shadow-[var(--shadow-soft)]",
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
    </motion.div>
  );
}

// Memoized streaming leaf: only the bubble whose content changed re-renders.
export const MessageBubble = memo(
  MessageBubbleBase,
  (a, b) => a.m.id === b.m.id && a.m.content === b.m.content && a.streaming === b.streaming,
);
