import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TTLCache, type TTLCacheOptions } from "./ttl-cache";

let caches: TTLCache<string>[] = [];

function makeCache(ttlMs = 1000, options?: TTLCacheOptions): TTLCache<string> {
    const c = new TTLCache<string>(ttlMs, options);
    caches.push(c);
    return c;
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    for (const c of caches) c.destroy();
    caches = [];
    vi.useRealTimers();
});

describe("TTLCache", () => {
    it("returns entries before expiry and drops them after", () => {
        const cache = makeCache();
        cache.set("a", "value");
        const entry = cache.get("a");
        expect(entry?.data).toBe("value");
        expect(entry?.expiresAt).toBe(entry!.timestamp + 1000);

        vi.advanceTimersByTime(1500);
        expect(cache.get("a")).toBeUndefined();
        expect(cache.size()).toBe(0); // expired read removes the entry
    });

    it("set resets the expiry clock", () => {
        const cache = makeCache();
        cache.set("a", "v1");
        vi.advanceTimersByTime(800);
        cache.set("a", "v2");
        vi.advanceTimersByTime(800); // 1600ms since first set, 800 since second
        expect(cache.get("a")?.data).toBe("v2");
    });

    it("sweeps expired entries without a read", () => {
        const cache = makeCache();
        cache.set("a", "value");
        vi.advanceTimersByTime(61 * 1000);
        expect(cache.size()).toBe(0);
    });

    it("keeps an expired entry readable through getStale during the grace period only", () => {
        const cache = makeCache(1000, { graceMs: 5000 });
        cache.set("a", "value");
        vi.advanceTimersByTime(3000);
        expect(cache.get("a")).toBeUndefined();
        expect(cache.getStale("a")?.data).toBe("value");
        vi.advanceTimersByTime(3001);
        expect(cache.getStale("a")).toBeUndefined();
    });

    it("evicts the oldest write beyond maxEntries", () => {
        const cache = makeCache(1000, { maxEntries: 2 });
        cache.set("a", "1");
        cache.set("b", "2");
        cache.set("a", "3"); // "b" is now the oldest
        cache.set("c", "4");
        expect(cache.get("b")).toBeUndefined();
        expect(cache.get("a")?.data).toBe("3");
        expect(cache.size()).toBe(2);
    });

    it("adds no process signal listeners (they would suppress default termination)", () => {
        const before = process.listenerCount("SIGTERM") + process.listenerCount("SIGINT");
        makeCache();
        expect(process.listenerCount("SIGTERM") + process.listenerCount("SIGINT")).toBe(before);
    });

    it("destroy is idempotent and stops the sweep", () => {
        const cache = makeCache();
        cache.set("a", "value");
        cache.destroy();
        cache.destroy();
        expect(cache.size()).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
});
