import type { ButtonHTMLAttributes } from "react";

import { cn } from "@/lib/cn";

/**
 * Shared small destructive / close affordance (✕, Remove, delete). One padding + radius +
 * hover/focus treatment everywhere. `revealOnHover` is for list rows where the control should
 * stay hidden until the row is hovered/focused (and is always shown on keyboard focus).
 */
export function IconButton({
  className,
  revealOnHover,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { revealOnHover?: boolean }) {
  return (
    <button
      className={cn(
        "shrink-0 rounded-full px-2 py-1 text-[12px] text-ink-soft transition hover:text-ink",
        revealOnHover &&
          "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100",
        className,
      )}
      {...props}
    />
  );
}
