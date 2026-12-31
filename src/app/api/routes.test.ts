import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const RIDE = "0de1413a-73ee-46cf-af2e-c491cc7c7d3b";

const { after, isUnknownRide, loadWaitTimes, typical } = vi.hoisted(() => ({
    after: vi.fn(),
    isUnknownRide: vi.fn(),
    loadWaitTimes: vi.fn(),
    typical: { getAllTypicalProfiles: vi.fn(), getTypicalProfile: vi.fn(), knownRideIds: vi.fn() },
}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after }));
vi.mock("@/lib/wait-times-server", async (original) => ({
    ...(await original<typeof import("@/lib/wait-times-server")>()),
    isUnknownRide,
    loadWaitTimes,
}));
vi.mock("@/lib/typical-server", async (original) => ({
    ...(await original<typeof import("@/lib/typical-server")>()),
    ...typical,
}));

import { GET as health } from "./health/route";
import { GET as waits } from "./ride-wait-times/route";
import { GET as usual } from "./typical/route";
import { MAX_REQUESTS, resetRateLimitForTests } from "@/lib/rate-limit";
import { UpstreamError } from "@/lib/wait-times-server";

const request = (path: string) => new NextRequest(`https://site.test${path}`);
const snapshot = (extra = {}) => ({ data: { liveWaitTime: [] }, fetchedAt: Date.now(), fromCache: false, ...extra });

beforeEach(() => {
    resetRateLimitForTests();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    isUnknownRide.mockResolvedValue(false);
    loadWaitTimes.mockResolvedValue(snapshot());
});

describe("GET /api/ride-wait-times", () => {
    it.each([
        ["?ride_id=nope", 400],
        ["?window_hours=0", 400],
        ["?window_hours=169", 400],
        ["?window_hours=1.5", 400],
        ["?window_hours=abc", 400],
    ])("rejects %s without calling upstream", async (query, status) => {
        const response = await waits(request(`/api/ride-wait-times${query}`));
        expect(response.status).toBe(status);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual({ error: expect.any(String) });
        expect(loadWaitTimes).not.toHaveBeenCalled();
    });

    it("404s a well-formed id that isn't in the atlas", async () => {
        isUnknownRide.mockResolvedValue(true);
        expect((await waits(request(`/api/ride-wait-times?ride_id=${RIDE}`))).status).toBe(404);
        expect(loadWaitTimes).not.toHaveBeenCalled();
    });

    it("lets caches keep a snapshot only for the rest of its minute", async () => {
        loadWaitTimes.mockResolvedValue(snapshot({ fetchedAt: Date.now() - 45_000, fromCache: true }));
        const response = await waits(request("/api/ride-wait-times"));
        expect(response.headers.get("cache-control")).toMatch(/s-maxage=1[45],/);
        expect(response.headers.get("x-data-source")).toBe("memory-cache");
    });

    it("marks a stale stand-in and barely caches it", async () => {
        loadWaitTimes.mockResolvedValue(snapshot({ fromCache: true, stale: true }));
        const response = await waits(request("/api/ride-wait-times"));
        expect(response.headers.get("x-data-source")).toBe("stale-cache");
        expect(response.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=10");
    });

    it("passes upstream failures through and hides internal ones", async () => {
        loadWaitTimes.mockRejectedValueOnce(new UpstreamError("slow", 504));
        const upstream = await waits(request("/api/ride-wait-times"));
        expect([upstream.status, await upstream.json()]).toEqual([504, { error: "slow" }]);

        loadWaitTimes.mockRejectedValueOnce(new Error("secret detail"));
        const internal = await waits(request("/api/ride-wait-times"));
        expect([internal.status, await internal.json()]).toEqual([500, { error: "Failed to fetch wait times" }]);
    });

    it("answers 429 with Retry-After once over the limit", async () => {
        for (let i = 0; i < MAX_REQUESTS; i++) await waits(request("/api/ride-wait-times"));
        const response = await waits(request("/api/ride-wait-times"));
        expect(response.status).toBe(429);
        expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    });
});

describe("GET /api/typical", () => {
    it("caches a complete answer but not a partial one, and keeps building after responding", async () => {
        typical.getAllTypicalProfiles.mockResolvedValueOnce({ profiles: {}, pending: 0 });
        expect((await usual(request("/api/typical"))).headers.get("cache-control")).toContain("s-maxage=3600");
        typical.getAllTypicalProfiles.mockResolvedValueOnce({ profiles: {}, pending: 3 });
        expect((await usual(request("/api/typical"))).headers.get("cache-control")).toBe("no-store");
        expect(after).toHaveBeenCalledTimes(2);
    });

    it("validates ride_id", async () => {
        typical.knownRideIds.mockResolvedValue([]);
        expect((await usual(request("/api/typical?ride_id=x"))).status).toBe(400);
        expect((await usual(request(`/api/typical?ride_id=${RIDE}`))).status).toBe(404);
        expect(typical.getTypicalProfile).not.toHaveBeenCalled();
    });
});

describe("GET /api/health", () => {
    it("is a plain liveness check that reveals no configuration", async () => {
        const response = await health(request("/api/health"));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ status: "healthy", timestamp: expect.any(String), checks: {} });
        expect(loadWaitTimes).not.toHaveBeenCalled();
    });

    it("turns 503 when asked to check data and only stale data is available", async () => {
        vi.stubEnv("HEALTH_CHECK_APIS", "true");
        loadWaitTimes.mockResolvedValue(snapshot({ stale: true }));
        const response = await health(request("/api/health"));
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ checks: { waitTimesApi: false } });
    });
});
