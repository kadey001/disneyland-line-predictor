import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TTLCache } from "./ttl-cache";

// The cache logs every operation; keep test output quiet.
let caches: TTLCache<string>[] = [];

function makeCache(ttlMs?: number): TTLCache<string> {
    const c = new TTLCache<string>(ttlMs);
    caches.push(c);
    return c;
}

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.useFakeTimers();
});

afterEach(() => {
    for (const c of caches) c.destroy();
    caches = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("TTLCache", () => {
    it("returns entries before expiry and drops them after", () => {
        const cache = makeCache(1000);
        cache.set("a", "value");

        const entry = cache.get("a");
        expect(entry?.data).toBe("value");
        expect(entry?.expiresAt).toBe(entry!.timestamp + 1000);

        vi.advanceTimersByTime(1500);
        expect(cache.get("a")).toBeUndefined();
        expect(cache.size()).toBe(0); // expired read removes the entry
    });

    it("set resets the expiry clock", () => {
        const cache = makeCache(1000);
        cache.set("a", "v1");
        vi.advanceTimersByTime(800);
        cache.set("a", "v2");
        vi.advanceTimersByTime(800); // 1600ms since first set, 800 since second
        expect(cache.get("a")?.data).toBe("v2");
    });

    it("periodic cleanup evicts expired entries without a read", () => {
        const cache = makeCache(1000);
        cache.set("a", "value");
        vi.advanceTimersByTime(61 * 1000); // past the 60s cleanup interval
        expect(cache.size()).toBe(0);
    });

    it("clear empties the cache", () => {
        const cache = makeCache();
        cache.set("a", "1");
        cache.set("b", "2");
        cache.clear();
        expect(cache.size()).toBe(0);
    });

    it("stats reports size and keys", () => {
        const cache = makeCache();
        cache.set("a", "1");
        cache.set("b", "2");
        expect(cache.stats()).toEqual({ size: 2, entries: ["a", "b"] });
    });

    it("destroy detaches the per-instance process listeners", () => {
        const baseline = {
            exit: process.listenerCount("exit"),
            sigint: process.listenerCount("SIGINT"),
            sigterm: process.listenerCount("SIGTERM"),
        };

        const cache = new TTLCache<string>(1000);
        expect(process.listenerCount("exit")).toBe(baseline.exit + 1);
        expect(process.listenerCount("SIGINT")).toBe(baseline.sigint + 1);
        expect(process.listenerCount("SIGTERM")).toBe(baseline.sigterm + 1);

        cache.destroy();
        expect(process.listenerCount("exit")).toBe(baseline.exit);
        expect(process.listenerCount("SIGINT")).toBe(baseline.sigint);
        expect(process.listenerCount("SIGTERM")).toBe(baseline.sigterm);
    });

    it("destroy is idempotent and stops the cleanup interval", () => {
        const cache = makeCache(1000);
        cache.set("a", "value");
        cache.destroy();
        cache.destroy(); // second call must not throw or over-remove listeners
        expect(cache.size()).toBe(0);
        // Advancing past the cleanup interval after destroy must not throw.
        vi.advanceTimersByTime(120 * 1000);
    });
});
