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
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var r=localStorage.getItem('gild-theme');if(!r)return;var s=JSON.parse(r);var id=s&&s.state&&s.state.themeId;if(!id)return;var d=document.documentElement;d.setAttribute('data-theme',id);d.style.colorScheme=['aqua','offwhite','sakura'].indexOf(id)>=0?'light':'dark';d.dataset.animatedBg=['space','synthwave','ocean','matrix','sakura','aurora','sunset','nebula','cyber','ember','crimson','mercury','hive','lava','forge','rainfall','snowfall','lagoon'].indexOf(id)>=0?'on':'off';}catch(e){}})();",
          }}
        />
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
        <RegisterSW />
      </body>
    </html>
  );
}
