import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ThemeProvider } from "@/providers";
import "./globals.css";
import Header from "@/components/header";
import Footer from "@/components/footer";
import SkyBackground from "@/components/sky-background";
import { Analytics } from "@vercel/analytics/next"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { ErrorBoundaryWrapper } from "@/components/error-boundary-wrapper";

// Fonts are bundled (variable woff2, SIL Open Font License — see ./fonts)
// rather than fetched from Google at build time, so a build or dev start never
// depends on what the font service returns that day.
const cormorant = localFont({
  src: "./fonts/cormorant-garamond-latin-wght-normal.woff2",
  variable: "--font-cormorant",
  weight: "300 700",
  display: "swap",
  fallback: ["Georgia", "serif"],
});

const mulish = localFont({
  src: "./fonts/mulish-latin-wght-normal.woff2",
  variable: "--font-mulish",
  weight: "200 1000",
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

const DESCRIPTION = "Less waiting, more wonder. Live ride wait times, what's usual for this hour, and where each line is heading next.";

export const metadata: Metadata = {
  title: { default: "Line Magic — Live Wait Times", template: "%s · Line Magic" },
  description: DESCRIPTION,
  applicationName: "Line Magic",
  openGraph: {
    title: "Line Magic — Live Wait Times",
    description: DESCRIPTION,
    siteName: "Line Magic",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#13112e" },
    { media: "(prefers-color-scheme: light)", color: "#a9daff" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${cormorant.variable} ${mulish.variable} antialiased min-h-screen flex flex-col`}
      >
        <ErrorBoundaryWrapper>
          <ThemeProvider>
            <a href="#main" className="lm-skip">Skip to content</a>
            <SkyBackground />
            <Header />
            <main id="main" className="relative z-[1] flex-1">
              {children}
            </main>
            <Footer />
            {process.env.NODE_ENV === 'production' && <Analytics />}
            {process.env.NODE_ENV === 'production' && <SpeedInsights />}
          </ThemeProvider>
        </ErrorBoundaryWrapper>
      </body>
    </html>
  );
}
