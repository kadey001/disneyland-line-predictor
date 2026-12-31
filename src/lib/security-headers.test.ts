import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "./security-headers";

describe("contentSecurityPolicy", () => {
    it("names no other origin and allows no eval in production", () => {
        const csp = contentSecurityPolicy({ isDev: false, isPreview: false });
        expect(csp).not.toMatch(/https?:|wss?:|unsafe-eval|\*/);
        expect(csp).toContain("frame-ancestors 'none'");
    });

    it("relaxes only what development and previews need", () => {
        expect(contentSecurityPolicy({ isDev: true, isPreview: false })).toContain("'unsafe-eval'");
        const preview = contentSecurityPolicy({ isDev: false, isPreview: true });
        expect(preview).toContain("https://vercel.live");
        expect(preview).not.toContain("unsafe-eval");
    });
});

describe("securityHeaders", () => {
    it("sends each header once", () => {
        const keys = securityHeaders({ isDev: false, isPreview: false }).map((h) => h.key);
        expect(new Set(keys).size).toBe(keys.length);
    });
});
