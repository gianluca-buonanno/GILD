"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { applyPerfMode } from "@/lib/perf";
import { applyTheme } from "@/lib/theme/apply";
import { DEFAULT_THEME, THEME_MAP } from "@/lib/theme/themes";
import { useTheme } from "@/store/theme";

/** Applies the selected theme (+ user overrides) to <html> whenever it changes. */
function ThemeApplier() {
  const themeId = useTheme((s) => s.themeId);
  const setTheme = useTheme((s) => s.setTheme);
  const custom = useTheme((s) => s.customs[s.themeId]);
  useEffect(() => {
    if (!THEME_MAP[themeId]) {
      setTheme(DEFAULT_THEME); // a removed/renamed theme was persisted — migrate to default
      return;
    }
    applyTheme(themeId, custom);
  }, [themeId, custom, setTheme]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  );

  useEffect(() => {
    applyPerfMode();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeApplier />
      {children}
    </QueryClientProvider>
  );
}
