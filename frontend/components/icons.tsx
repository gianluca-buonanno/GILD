import type { ReactElement, ReactNode } from "react";

type IconProps = { className?: string; size?: number };

function Svg({ size = 18, className, children }: IconProps & { children: ReactNode }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const Sparkles = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3l1.7 4.6L18.5 9l-4.8 1.4L12 15l-1.7-4.6L5.5 9l4.8-1.4z" />
    <path d="M19 14l.7 1.9 1.8.6-1.8.6L19 19l-.7-1.9-1.8-.6 1.8-.6z" />
  </Svg>
);

export const ChatIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 12a8 8 0 0 1-11.4 7.2L4 21l1.8-5.1A8 8 0 1 1 21 12z" />
    <path d="M8.5 11h7M8.5 14h4" />
  </Svg>
);

export const Sun = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
);

export const Moon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </Svg>
);

export const Send = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 12l16-8-6 16-3-6-7-2z" />
  </Svg>
);

export const Stop = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2.5" />
  </Svg>
);

export const Plus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const Menu = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
);

export const Globe = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.6 2.7 2.6 15.3 0 18M12 3c-2.6 2.7-2.6 15.3 0 18" />
  </Svg>
);

export const Lock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Svg>
);

export const LockOpen = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    {/* Symmetric U-shackle (legs at x=8 and x=16, centered on x=12), lifted off the body to read "open". */}
    <path d="M8 8V5a4 4 0 0 1 8 0v3" />
  </Svg>
);

export const Palette = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.6-1.6 0-.4-.2-.8-.5-1.1-.3-.3-.5-.6-.5-1 0-.8.7-1.4 1.5-1.4H15a4 4 0 0 0 4-4c0-4.4-3.1-8-7-8z" />
    <circle cx="7.5" cy="11.5" r="1.1" />
    <circle cx="10.5" cy="7.5" r="1.1" />
    <circle cx="14.5" cy="7.5" r="1.1" />
    <circle cx="16.5" cy="11.5" r="1.1" />
  </Svg>
);

export const Shield = (p: IconProps) => (
  <Svg {...p}>
    {/* Bounds x[4,20] y[3,21], centered on (12,12) to match the Globe's footprint exactly. */}
    <path d="M12 3l8 3v5c0 5.2-3.3 8.4-8 10-4.7-1.6-8-4.8-8-10V6z" />
    <path d="M9.2 12.2l1.9 1.9 3.7-4" />
  </Svg>
);

export const Cookbook = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 5a2 2 0 0 1 2-2h11v18H6a2 2 0 0 1-2-2z" />
    <path d="M9 3v18M13 8h3" />
  </Svg>
);

export const Agent = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="8" width="14" height="11" rx="3" />
    <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" />
  </Svg>
);

export const Compare = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3v18M5 7h4M5 11h4M15 7h4M15 11h4" />
    <rect x="3" y="4" width="18" height="16" rx="2" />
  </Svg>
);

export const Documents = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 3h7l4 4v14H7z" />
    <path d="M14 3v4h4M10 13h5M10 16h5" />
  </Svg>
);

export const Memory = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 14h3M19 9h3M19 14h3" />
  </Svg>
);

export const Notes = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 9h6M9 13h6M9 17h3" />
  </Svg>
);

export const Research = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4-4" />
  </Svg>
);

export const Tasks = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="M4 5.5l1.1 1.1L7.5 4.2M4 11.5l1.1 1.1L7.5 10.2M4 17.5l1.1 1.1L7.5 16.2" />
  </Svg>
);

export const Bell = (p: IconProps) => (
  <Svg {...p}>
    <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </Svg>
);

export const Calendar = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="16" rx="2" />
    <path d="M3 9h18M8 3v3M16 3v3" />
  </Svg>
);

export const Email = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M4 7l8 6 8-6" />
  </Svg>
);

export const History = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.1 9a9 9 0 1 1-.9 4.5" />
    <path d="M3 4v5h5" />
    <path d="M12 8v4.5l3 1.8" />
  </Svg>
);

export const Library = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 6.5C10.5 5.5 8 5 4 5v13c4 0 6.5.5 8 1.6 1.5-1.1 4-1.6 8-1.6V5c-4 0-6.5.5-8 1.5z" />
    <path d="M12 6.5v13" />
  </Svg>
);

export const Graph = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="17.5" r="2.3" />
    <circle cx="18" cy="15.5" r="2.3" />
    <circle cx="13" cy="6" r="2.3" />
    <path d="M7.8 16.2 11.3 8M15.8 13.7 14 8.2" />
  </Svg>
);

export const Eye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

export const Info = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 7.6h.01" />
  </Svg>
);

export const Pin = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 4h6M10 4v5l-2 3h8l-2-3V4M12 15v5" />
  </Svg>
);

export const Pencil = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20l4-1L19 8l-3-3L5 16z" />
    <path d="M14 7l3 3" />
  </Svg>
);

export const Dots = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </Svg>
);

export const System = (p: IconProps) => (
  <Svg {...p}>
    <rect x="7" y="7" width="10" height="10" rx="1.5" />
    <rect x="10" y="10" width="4" height="4" rx="0.5" />
    <path d="M10 3v2M14 3v2M10 19v2M14 19v2M3 10h2M3 14h2M19 10h2M19 14h2" />
  </Svg>
);

export const Mic = (p: IconProps) => (
  <Svg {...p}>
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0" />
    <path d="M12 18v3M8.5 21h7" />
  </Svg>
);

export const Speaker = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9v6h4l5 4V5L8 9H4z" />
    <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
  </Svg>
);

export const SpeakerOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9v6h4l5 4V5L8 9H4z" />
    <path d="M17 10l4 4M21 10l-4 4" />
  </Svg>
);

const MAP: Record<string, (p: IconProps) => ReactElement> = {
  chat: ChatIcon,
  system: System,
  cookbook: Cookbook,
  agent: Agent,
  compare: Compare,
  documents: Documents,
  memory: Memory,
  notes: Notes,
  tasks: Tasks,
  research: Research,
  library: Library,
  mic: Mic,
  eye: Eye,
  calendar: Calendar,
  email: Email,
  sparkles: Sparkles,
};

export function iconFor(name: string): (p: IconProps) => ReactElement {
  return MAP[name] ?? Sparkles;
}
