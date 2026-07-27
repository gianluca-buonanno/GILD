import type { HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

type Props = HTMLAttributes<HTMLDivElement>;

/** A frosted-glass surface (real backdrop blur). Use for chrome only — not list items. */
export function GlassPanel({ className, children, ...props }: Props) {
  return (
    <div className={cn("glass", className)} {...props}>
      {children}
    </div>
  );
}
