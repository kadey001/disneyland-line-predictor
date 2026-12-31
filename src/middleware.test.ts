import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "./middleware";

const call = (origin?: string, method = "GET") =>
    middleware(new NextRequest("https://site.test/api/health", { method, headers: origin ? { origin } : {} }));

afterEach(() => vi.unstubAllEnvs());

describe("CORS middleware", () => {
    it("allows only listed origins", () => {
        vi.stubEnv("ALLOWED_ORIGINS", "https://a.test, https://b.test/");
        expect(call("https://b.test").headers.get("access-control-allow-origin")).toBe("https://b.test");
        expect(call("https://evil.test").headers.get("access-control-allow-origin")).toBeNull();
        expect(call().headers.get("vary")).toContain("Origin");
    });

    it("allows nobody by default in production", () => {
        vi.stubEnv("ALLOWED_ORIGINS", undefined);
        vi.stubEnv("NODE_ENV", "production");
        expect(call("http://localhost:3000").headers.get("access-control-allow-origin")).toBeNull();
    });

    it("answers a preflight with 204", () => {
        vi.stubEnv("ALLOWED_ORIGINS", "https://a.test");
        const response = call("https://a.test", "OPTIONS");
        expect(response.status).toBe(204);
        expect(response.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    });
});
