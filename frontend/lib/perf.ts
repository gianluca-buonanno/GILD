/** Auto-engage a lighter render path on low-end devices / reduced-motion. */
export function applyPerfMode(): void {
  if (typeof window === "undefined") return;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowCores = (nav.hardwareConcurrency ?? 8) <= 4;
  const lowMem = (nav.deviceMemory ?? 8) <= 4;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const root = document.documentElement;
  if (lowCores || lowMem) root.dataset.perf = "lite";
  if (reduced) root.dataset.motion = "reduced";
}
