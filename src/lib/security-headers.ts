/**
 * Security headers sent with every response (see next.config.ts).
 *
 * Kept free of path aliases and app imports because next.config.ts loads it
 * before the build is set up.
 */

/**
 * Scripts and styles allow 'unsafe-inline': Next's hydration data and
 * next-themes' no-flash script are inline and differ per page, the UI uses
 * style attributes, and per-request nonces would rule out static pages. What
 * the policy does enforce: nothing loads from, connects to, frames, or submits
 * to another origin. Vercel Analytics and Speed Insights are served from this
 * origin (/_vercel/…), so they need no exception.
 */
export function contentSecurityPolicy({ isDev, isPreview }: { isDev: boolean; isPreview: boolean }): string {
    // The comment toolbar Vercel injects into preview deployments only.
    const toolbar = isPreview ? " https://vercel.live" : "";
    return [
        "default-src 'self'",
        // React's development build uses eval for debugging.
        `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${toolbar}`,
        `style-src 'self' 'unsafe-inline'${toolbar}`,
        `img-src 'self' data: blob:${toolbar}${isPreview ? " https://vercel.com" : ""}`,
        `font-src 'self' data:${toolbar}${isPreview ? " https://assets.vercel.com" : ""}`,
        `connect-src 'self'${isDev ? " ws: wss:" : ""}${toolbar}${isPreview ? " wss://ws-us3.pusher.com" : ""}`,
        `frame-src ${isPreview ? "https://vercel.live" : "'none'"}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ].join("; ");
}

export function securityHeaders(env: { isDev: boolean; isPreview: boolean }): { key: string; value: string }[] {
    return [
        { key: "Content-Security-Policy", value: contentSecurityPolicy(env) },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" }, // for browsers without frame-ancestors
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        // Ignored by browsers over plain http. No includeSubDomains or preload:
        // those bind sibling subdomains too, which is the domain owner's call.
        { key: "Strict-Transport-Security", value: "max-age=63072000" },
    ];
}
