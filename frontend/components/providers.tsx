"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { applyPerfMode } from "@/lib/perf";
import { registerQueryClient } from "@/lib/queryCache";
import { applyTheme } from "@/lib/theme/apply";
import { DEFAULT_THEME, THEME_MAP } from "@/lib/theme/themes";
import { usePrefs } from "@/store/prefs";
import { useTheme } from "@/store/theme";

/** Applies the selected theme (+ user overrides) to <html> whenever it changes. */
function ThemeApplier() {
  const themeId = useTheme((s) => s.themeId);
  const setTheme = useTheme((s) => s.setTheme);
  const custom = useTheme((s) => s.customs[s.themeId]);
  const reduceMotion = usePrefs((s) => s.reduceMotion);
  const reduceTransparency = usePrefs((s) => s.reduceTransparency);
  useEffect(() => {
    if (!THEME_MAP[themeId]) {
      setTheme(DEFAULT_THEME); // a removed/renamed theme was persisted — migrate to default
      return;
    }
    applyTheme(themeId, custom, { reduceMotion, reduceTransparency });
  }, [themeId, custom, setTheme, reduceMotion, reduceTransparency]);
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

  // Non-React code (the capture engine) needs to invalidate queries after it writes a note.
  registerQueryClient(queryClient);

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
