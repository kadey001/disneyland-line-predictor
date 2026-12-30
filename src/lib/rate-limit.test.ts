import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BUCKETS, MAX_REQUESTS, bucketKey, clientIp, rateLimitDelay, resetRateLimitForTests } from "./rate-limit";

const from = (xff: string) => new Headers({ "x-forwarded-for": xff });

beforeEach(() => {
    resetRateLimitForTests();
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("clientIp", () => {
    it("ignores forged leading X-Forwarded-For entries", () => {
        expect(clientIp(from("6.6.6.6, 203.0.113.9"))).toBe("203.0.113.9");
    });

    it("counts extra trusted proxies from the end", () => {
        vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
        expect(clientIp(from("6.6.6.6, 203.0.113.9, 10.0.0.1"))).toBe("203.0.113.9");
        expect(clientIp(from("203.0.113.9"))).toBe("203.0.113.9");
    });

    it("prefers Vercel's own header on Vercel, and only there", () => {
        const headers = new Headers({ "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": "203.0.113.9" });
        expect(clientIp(headers)).toBe("203.0.113.9");
        vi.stubEnv("VERCEL", "1");
        expect(clientIp(headers)).toBe("198.51.100.7");
    });
});

describe("bucketKey", () => {
    it("groups IPv6 by /64 and leaves IPv4 alone", () => {
        expect(bucketKey("203.0.113.9")).toBe("203.0.113.9");
        expect(bucketKey("::ffff:203.0.113.9")).toBe("::ffff:203.0.113.9");
        expect(bucketKey("2001:db8:0:1:aaaa::1")).toBe(bucketKey("2001:0DB8:0000:0001:bbbb:cccc:dddd:2"));
        expect(bucketKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
        expect(bucketKey("2001:db8:0:2::1")).not.toBe(bucketKey("2001:db8:0:1::1"));
    });
});

describe("rateLimitDelay", () => {
    it("limits after MAX_REQUESTS, says how long to wait, then resets", () => {
        for (let i = 0; i < MAX_REQUESTS; i++) expect(rateLimitDelay(from("1.1.1.1"), 0)).toBe(0);
        expect(rateLimitDelay(from("1.1.1.1"), 15_000)).toBe(45);
        expect(rateLimitDelay(from("2.2.2.2"), 15_000)).toBe(0); // others unaffected
        expect(rateLimitDelay(from("1.1.1.1"), 60_000)).toBe(0);
    });

    it("stays bounded by dropping the oldest window", () => {
        for (let i = 0; i < MAX_REQUESTS; i++) rateLimitDelay(from("1.1.1.1"), 0);
        for (let i = 0; i < MAX_BUCKETS; i++) rateLimitDelay(from(`c${i}`), 1);
        expect(rateLimitDelay(from("1.1.1.1"), 2)).toBe(0); // evicted, so counted afresh
    });
});
