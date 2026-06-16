import type { HTMLAttributes } from "react";

import { cn } from "@/lib/cn";

type Props = HTMLAttributes<HTMLDivElement> & { strong?: boolean };

/** A frosted-glass surface (real backdrop blur). Use for chrome only — not list items. */
export function GlassPanel({ strong, className, children, ...props }: Props) {
  return (
    <div className={cn("glass", strong && "glass-strong", className)} {...props}>
      {children}
    </div>
  );
}
