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
import { SITE_DESCRIPTION, SITE_NAME, SITE_THEME_COLOR, SITE_TITLE, getSiteUrl, jsonLd } from "@/lib/site";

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

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  ...(siteUrl && {
    metadataBase: siteUrl,
    // "./" resolves to each page's own path, without its query string, so
    // filtered views of the grid all point search engines at the one page.
    alternates: { canonical: "./" },
  }),
  title: { default: SITE_TITLE, template: `%s · ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: "default" },
  // Ids and wait numbers aren't phone numbers.
  formatDetection: { telephone: false },
  // No title or description here: each page's own are used for its share card.
  openGraph: { siteName: SITE_NAME, type: "website", locale: "en_US", ...(siteUrl && { url: "./" }) },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  // The site opens in its night theme whatever the device prefers.
  themeColor: SITE_THEME_COLOR,
};

const websiteJsonLd = jsonLd({
  "@type": "WebSite",
  name: SITE_NAME,
  description: SITE_DESCRIPTION,
  ...(siteUrl && { url: siteUrl.href }),
});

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
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: websiteJsonLd }} />
        <ErrorBoundaryWrapper>
          <ThemeProvider>
            <a href="#main" className="lm-skip">Skip to content</a>
            <SkyBackground />
            <Header />
            <main id="main" tabIndex={-1} className="relative z-[1] flex-1">
              {children}
            </main>
            <Footer />
            {/* Their scripts are served by Vercel itself (/_vercel/…) and 404 on any other host. */}
            {process.env.VERCEL && process.env.NODE_ENV === 'production' && <Analytics />}
            {process.env.VERCEL && process.env.NODE_ENV === 'production' && <SpeedInsights />}
          </ThemeProvider>
        </ErrorBoundaryWrapper>
      </body>
    </html>
  );
}
