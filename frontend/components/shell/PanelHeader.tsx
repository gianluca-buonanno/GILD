import type { ReactElement } from "react";

type IconComponent = (p: { className?: string; size?: number }) => ReactElement;

/**
 * Canonical panel header: IDENTITY ONLY — icon, title, subtitle.
 *
 * It deliberately accepts no children. Controls live in the bottom `ControlDeck` so the eye
 * never travels between a header cluster and a footer cluster; dropping the prop rather than
 * merely leaving it unused makes that a compile error instead of a convention.
 */
export function PanelHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: IconComponent;
  title: string;
  subtitle?: string;
}) {
  return (
    <header className="flex items-center gap-x-3 border-b border-[var(--glass-stroke)] px-4 py-3">
      <Icon className="text-accent" />
      <div className="min-w-0">
        <h1 className="truncate text-sm font-semibold leading-tight text-ink">{title}</h1>
        {subtitle && <p className="truncate text-[11px] text-ink-soft">{subtitle}</p>}
      </div>
    </header>
  );
}
