import { describe, expect, it } from "vitest";
import { getSiteUrl, jsonLd } from "./site";

const url = (env: Record<string, string>) => getSiteUrl(env)?.href ?? null;

describe("getSiteUrl", () => {
    it("prefers SITE_URL, then Vercel's production domain", () => {
        expect(url({ SITE_URL: "https://a.test/path/", VERCEL_PROJECT_PRODUCTION_URL: "b.test" })).toBe("https://a.test/");
        expect(url({ VERCEL_PROJECT_PRODUCTION_URL: "b.test", NODE_ENV: "production" })).toBe("https://b.test/");
        expect(url({ SITE_URL: "a.test" })).toBe("https://a.test/");
    });

    it("uses localhost only outside production", () => {
        expect(url({ NODE_ENV: "development" })).toBe("http://localhost:3000/");
        expect(url({ NODE_ENV: "production" })).toBeNull();
    });
});

describe("jsonLd", () => {
    it("cannot be broken out of by data", () => {
        const out = jsonLd({ name: "</script><b>" });
        expect(out).not.toContain("<");
        expect(JSON.parse(out).name).toBe("</script><b>");
    });
});
