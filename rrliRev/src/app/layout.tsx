import type { Metadata } from "next";
import { Suspense } from "react";
import { GlobalTooltip } from "@/components/global-tooltip";
import { RouteScrollToTop } from "@/components/route-scroll-to-top";
import { ToasterProvider } from "@/components/toaster-provider";
import "./globals.css";
import "@/styles/components.css";
import "@/styles/login.css";
import "@/styles/initial-setup.css";
import "@/styles/delivery-import.css";
import "@/styles/permissions.css";
import "@/styles/print.css";
import "@/styles/overrides.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RouteX | Logistics Operations & Finance",
  description:
    "RouteX delivery operations, drop-off tracking, POD documents, fleet profitability, and company finance system for Redeemed Route Logistics Inc.",
};

const themeInitScript = `
(function () {
  try {
    var storedTheme = window.localStorage.getItem("routex-theme");
    if (storedTheme === "dark" || storedTheme === "light") {
      document.documentElement.dataset.theme = storedTheme;
    }
    var prefRaw = window.localStorage.getItem("routex.design-preferences.default");
    if (prefRaw) {
      var p = JSON.parse(prefRaw);
      if (p.fontSize) document.documentElement.dataset.fontSize = p.fontSize;
      if (p.compactness) document.documentElement.dataset.compactness = p.compactness;
      if (p.dashboardLayout) document.documentElement.dataset.dashboardLayout = p.dashboardLayout;
      if (typeof p.reduceMotion === "boolean") document.documentElement.dataset.reduceMotion = String(p.reduceMotion);
    }
    if (!document.documentElement.dataset.reduceMotion && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      document.documentElement.dataset.reduceMotion = "true";
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@300;400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <Suspense fallback={null}>
          <RouteScrollToTop />
        </Suspense>
        {children}
        <GlobalTooltip />
        <ToasterProvider />
      </body>
    </html>
  );
}
