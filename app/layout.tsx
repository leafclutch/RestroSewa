import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";
import { RegisterServiceWorker } from "@/components/pwa/register-sw";
import { APPLE_SPLASH } from "@/lib/pwa/apple-splash";
import { cookies } from "next/headers";
import { ThemeSync } from "@/components/ui/theme-sync";

// The one typeface for the whole app — staff, admin, the customer menu. Manrope: open, sharp
// letterforms that stay legible at small sizes on a counter tablet, and real tabular figures
// (see `.tabular`) so prices line up in columns. Loaded as the VARIABLE font, so every weight
// from 200 to 800 is a real cut, never a browser-synthesised bold. `latin-ext` covers the
// currency signs and accented guest names. Printed tickets keep their monospace on purpose:
// thermal receipts align columns by character.
const appFont = Manrope({
  subsets: ["latin", "latin-ext"],
  variable: "--font-app",
  display: "swap",
});

export const metadata: Metadata = {
  title: "HRestroSewa",
  description: "Hospitality Management Platform",
  applicationName: "HRestroSewa",
  // No `manifest:` here — it would emit a SECOND <link rel="manifest"> without the
  // `crossorigin` attribute, and the browser would use whichever it saw first. The single
  // authoritative link is declared in <head> below.
  icons: {
    // `?v=2` cache-busts the HRestroSewa rebrand. Browsers cache favicons by URL and won't
    // re-fetch an unchanged path even after the file's bytes change — so the old cloche icon
    // lingered in tabs. Bumping the query forces a fresh fetch. Bump again if the icon changes.
    icon: [
      { url: "/icons/favicon-32.png?v=2", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png?v=2", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png?v=2", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    title: "HRestroSewa",
    // `default` gives black text on our own background. `black-translucent` would
    // slide the page up UNDER the clock and battery — a header rendered behind the
    // status bar, which is a thing you have to then fight with padding.
    statusBarStyle: "default",
  },
  // Nothing here is public; keep it out of search results.
  robots: { index: false, follow: false },

  other: {
    // Next emits only the modern `mobile-web-app-capable`, Chrome's replacement for
    // the vendor-prefixed tag. Safari does not read it. iOS has honoured the
    // manifest's `display: standalone` since 15.4, so a current iPhone is fine
    // either way — but on anything older this tag is the ONLY thing standing
    // between "launches as an app" and "launches in a Safari tab with a URL bar",
    // and it costs one line.
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  // Matches --color-canvas-soft (the app's background) so the status bar and the
  // page are one continuous surface with no band of colour between them.
  themeColor: "#f6f9fc",
  width: "device-width",
  initialScale: 1,
  // Lets the layout reach into the notch/home-indicator area. Nothing is drawn
  // there yet — this only makes env(safe-area-inset-*) return real numbers, which
  // Phase 3 needs.
  viewportFit: "cover",
  // Deliberately NOT locking zoom. Pinch-to-zoom is an accessibility affordance,
  // and a waiter squinting at a table number in a dim dining room is exactly the
  // person who needs it.
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const theme = cookieStore.get("theme")?.value || "light";

  return (
    <html lang="en" className={`${appFont.variable} ${theme}`} suppressHydrationWarning>
      <head>
        {/*
          Declared by hand, NOT via `metadata.manifest`, for one attribute:
          `crossOrigin="use-credentials"`. A web app manifest is fetched WITHOUT cookies by
          default, and app/manifest.ts reads `rs_last_slug` to decide which restaurant the
          installed app should start on. Without this the manifest request arrives
          anonymous, the cookie is invisible, and every installed app would silently start
          on the generic login — the exact failure this is meant to prevent.
        */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />

        {/* Anti-theme-flash script. A PLAIN inline <script>, parsed and run by the browser
            before it paints anything below it — that is the whole point.
            It was `next/script` with `beforeInteractive`, which in the App Router does NOT run
            before paint: Next emits it as `self.__next_s.push(...)` and runs it only once its
            own bundle has loaded. Measured frame by frame on the QR page: the menu painted
            LIGHT, then flipped to dark — a white flash on every dark-mode phone.
            This element sits in the server-rendered <head> of the root layout, so React only
            ever hydrates it and never creates it on the client (the case React 19 warns
            about). suppressHydrationWarning: the browser has already run it. */}
        <script
          id="rs-theme-init"
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var p = window.location.pathname;
                  var isDashboard = p.startsWith('/admin') || p.startsWith('/employee');
                  var isCustomer = p.startsWith('/c/');
                  var dark = false;
                  if (isDashboard) {
                    var theme = document.cookie.split('; ').find(function(row) { return row.startsWith('theme='); })?.split('=')[1] || 'light';
                    dark = theme === 'dark';
                  } else if (isCustomer) {
                    // Customer menu follows the device — set it before paint so there's no light flash.
                    dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  }
                  if (dark) {
                    document.documentElement.classList.add('dark');
                  } else {
                    document.documentElement.classList.remove('dark');
                  }
                } catch (e) {}
              })()
            `,
          }}
        />
        {/* iOS launch images. Safari matches on an exact device query and shows a
            blank white screen when nothing matches, so these are generated per
            device rather than written by hand — see scripts/generate-pwa-assets.mjs. */}
        {APPLE_SPLASH.map((s) => (
          <link
            key={s.href}
            rel="apple-touch-startup-image"
            href={s.href}
            media={s.media}
          />
        ))}
      </head>
      <body>
        <ThemeSync />
        {children}
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
