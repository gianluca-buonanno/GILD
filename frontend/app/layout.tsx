import type { Metadata, Viewport } from "next";

import { Providers } from "@/components/providers";
import { RegisterSW } from "@/components/pwa/RegisterSW";
import { AppShell } from "@/components/shell/AppShell";

import "./globals.css";

export const metadata: Metadata = {
  title: "GILD — Locally Deployed",
  description: "Generative Intelligence, Locally Deployed. Your local-first, private AI workspace.",
  applicationName: "GILD",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "GILD", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#1ec8f5",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="aqua" suppressHydrationWarning>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
        <RegisterSW />
      </body>
    </html>
  );
}
