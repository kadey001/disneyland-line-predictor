import { cleanEnvVar } from "./config";

/** Site-wide identity used by metadata, the manifest, structured data and social images. */
export const SITE_NAME = "Line Magic";
export const SITE_TITLE = "Line Magic — Live Theme-Park Wait Times";
export const SITE_DESCRIPTION =
    "Live theme-park ride wait times, what's usual for this hour, and where each line is heading next. Less waiting, more wonder.";
/** The top of the night sky; also the manifest background and browser chrome. */
export const SITE_THEME_COLOR = "#13112e";

/**
 * The public address of the site, for canonical links, the sitemap and social
 * images. In order: SITE_URL; Vercel's production domain (set automatically
 * there, and deliberately also used by previews so they point at the real
 * site); localhost in development. Null when a production server hasn't been
 * told its address: better no canonical than a wrong one.
 */
export function getSiteUrl(env: Record<string, string | undefined> = process.env): URL | null {
    const configured = cleanEnvVar(env.SITE_URL) || cleanEnvVar(env.VERCEL_PROJECT_PRODUCTION_URL);
    if (configured) {
        const url = new URL(/^https?:\/\//i.test(configured) ? configured : `https://${configured}`);
        return new URL(url.origin);
    }
    return env.NODE_ENV === "production" ? null : new URL("http://localhost:3000");
}

/** Serialises structured data for a <script> tag; "<" is escaped so data can't close it. */
export function jsonLd(data: Record<string, unknown>): string {
    return JSON.stringify({ "@context": "https://schema.org", ...data }).replace(/</g, "\\u003c");
}
