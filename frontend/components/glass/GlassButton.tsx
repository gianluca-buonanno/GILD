"use client";

import { type HTMLMotionProps, motion } from "motion/react";

import { cn } from "@/lib/cn";
import { SNAPPY } from "@/lib/motion";

type Props = HTMLMotionProps<"button"> & { accent?: boolean };

export function GlassButton({ accent, className, children, disabled, ...props }: Props) {
  return (
    <motion.button
      whileTap={{ scale: 0.95 }}
      whileHover={disabled ? undefined : { y: -1 }}
      transition={SNAPPY}
      disabled={disabled}
      className={cn(
        "inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium",
        "border border-[var(--glass-stroke)] shadow-[var(--shadow-soft)]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        accent ? "text-white" : "text-ink",
        className,
      )}
      style={{ background: accent ? "var(--bubble-user)" : "var(--glass-fill-strong)" }}
      {...props}
    >
      {children}
    </motion.button>
  );
}
