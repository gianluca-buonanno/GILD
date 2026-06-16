import type { ReactElement, ReactNode } from "react";

type IconComponent = (p: { className?: string; size?: number }) => ReactElement;

/**
 * Shared empty / first-run state. One look across every tab: a soft accent icon tile,
 * a heading, an optional subtitle, and optional children (e.g. example chips or a CTA).
 */
export function EmptyState({
  icon: Icon,
  title,
  subtitle,
  children,
  compact,
}: {
  icon: IconComponent;
  title: string;
  subtitle?: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="grid h-full place-items-center px-6 py-10 text-center">
      <div className="flex flex-col items-center gap-3">
        <div
          className={
            compact
              ? "grid h-12 w-12 place-items-center rounded-2xl"
              : "grid h-16 w-16 place-items-center rounded-3xl"
          }
          style={{ background: "var(--accent-soft)" }}
        >
          <Icon className="text-accent" size={compact ? 22 : 28} />
        </div>
        <div>
          <h2 className={compact ? "text-base font-semibold text-ink" : "text-xl font-semibold text-ink"}>
            {title}
          </h2>
          {subtitle && <p className="mx-auto mt-1 max-w-sm text-sm text-ink-soft">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}
