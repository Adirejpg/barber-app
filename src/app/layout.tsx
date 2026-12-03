import type { Metadata, Viewport } from "next";
// Self-hosted fonts: no third-party requests, works offline.
import "@fontsource/secular-one/400.css";
import "@fontsource/assistant/400.css";
import "@fontsource/assistant/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "קביעת תור",
  description: "קביעת תור לספר בכמה שניות",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "תורים", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#14463c",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
