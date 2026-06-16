import type { ReactElement, ReactNode } from "react";

type IconComponent = (p: { className?: string; size?: number }) => ReactElement;

/** Canonical panel header used across every workspace tab for visual consistency. */
export function PanelHeader({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  icon: IconComponent;
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--glass-stroke)] px-4 py-3">
      <Icon className="text-accent" />
      <div className="mr-auto">
        <h1 className="text-sm font-semibold leading-tight text-ink">{title}</h1>
        {subtitle && <p className="text-[11px] text-ink-soft">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}
