import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_WAIT_TIMES_API_URL, cleanEnvVar, resolveWaitTimesApiUrl } from "./config";

describe("cleanEnvVar", () => {
    it("strips whitespace and matching quotes only", () => {
        expect(cleanEnvVar('  "https://a.test" ')).toBe("https://a.test");
        expect(cleanEnvVar("'x'")).toBe("x");
        expect(cleanEnvVar("\"x'")).toBe("\"x'");
        expect(cleanEnvVar(undefined)).toBe("");
    });
});

describe("resolveWaitTimesApiUrl", () => {
    it("falls back to the deployed API when unset or blank", () => {
        expect(resolveWaitTimesApiUrl(undefined)).toBe(DEFAULT_WAIT_TIMES_API_URL);
        expect(resolveWaitTimesApiUrl('""')).toBe(DEFAULT_WAIT_TIMES_API_URL);
    });

    it("drops trailing slashes", () => {
        expect(resolveWaitTimesApiUrl("http://localhost:8080//")).toBe("http://localhost:8080");
    });

    it("rejects a malformed or non-http value", () => {
        expect(() => resolveWaitTimesApiUrl("localhost")).toThrow(ConfigError);
        expect(() => resolveWaitTimesApiUrl("localhost:8080")).toThrow(ConfigError);
    });
});
