import { describe, expect, it } from "vitest";
import type { WaitTimesResponse } from "./types";
import { CLOSED_QUIET_MS, STALE_AFTER_MS, buildRideList, feedFreshness, shortestPicks, summarize } from "./ride-list";

const NOW = new Date("2026-07-15T20:00:00Z");
const iso = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60000).toISOString();

function data(live: { id: string; wait: number | null; status?: string; minAgo?: number }[]): WaitTimesResponse {
    return {
        attractionAtlas: [
            { parkId: "dl", parkName: "Disneyland Park", rides: live.map((l) => ({ rideId: l.id, rideName: `Ride ${l.id}` })) },
        ],
        liveWaitTime: live.map((l) => ({
            rideId: l.id,
            rideName: `Ride ${l.id}`,
            waitTime: l.wait,
            status: l.status ?? "OPERATING",
            lastUpdated: iso(l.minAgo ?? 2),
        })),
        groupedRidesHistory: {},
    };
}

describe("buildRideList", () => {
    it("returns [] without data", () => {
        expect(buildRideList(null)).toEqual([]);
        expect(buildRideList(undefined)).toEqual([]);
    });

    it("merges atlas identity with live status and park presentation", () => {
        const [ride] = buildRideList(data([{ id: "a", wait: 25 }]), NOW);
        expect(ride).toMatchObject({ id: "a", name: "Ride a", parkLabel: "Disneyland", isOpen: true, waitTime: 25, isStale: false });
    });

    it("keeps a 0-minute walk-on as 0, not null", () => {
        expect(buildRideList(data([{ id: "a", wait: 0 }]), NOW)[0].waitTime).toBe(0);
    });

    it("treats a ride missing from the live list as unknown and not open", () => {
        const d = data([{ id: "a", wait: 10 }]);
        d.liveWaitTime = [];
        expect(buildRideList(d, NOW)[0]).toMatchObject({ status: "UNKNOWN", isOpen: false, waitTime: null, lastUpdated: null, isStale: false });
    });

    it("marks an old reading stale and no longer open", () => {
        const staleMin = STALE_AFTER_MS / 60000 + 1;
        const [fresh, stale] = buildRideList(data([{ id: "a", wait: 10, minAgo: 5 }, { id: "b", wait: 10, minAgo: staleMin }]), NOW);
        expect(fresh).toMatchObject({ isStale: false, isOpen: true });
        expect(stale).toMatchObject({ isStale: true, isOpen: false, waitTime: 10 });
    });

    it("marks nothing stale until the current time is known", () => {
        const [ride] = buildRideList(data([{ id: "a", wait: 10, minAgo: 600 }]), null);
        expect(ride).toMatchObject({ isStale: false, isOpen: true });
    });
});

describe("summarize / shortestPicks", () => {
    const rides = buildRideList(
        data([
            { id: "a", wait: 10 },
            { id: "b", wait: 60 },
            { id: "c", wait: 0, status: "DOWN" },
            { id: "d", wait: null },
            { id: "e", wait: 5, minAgo: 120 },
            { id: "f", wait: 0, status: "CLOSED" },
        ]),
        NOW,
    );

    it("counts only rides with a live, trustworthy wait", () => {
        expect(summarize(rides)).toMatchObject({ total: 6, openCount: 2, downCount: 1, avgWait: 35, busiest: "Ride b", busiestId: "b", busiestWait: 60 });
    });

    it("handles an all-closed park", () => {
        const closed = buildRideList(data([{ id: "a", wait: 0, status: "CLOSED" }]), NOW);
        expect(summarize(closed)).toMatchObject({ openCount: 0, avgWait: 0, busiestId: null, busiestWait: null });
        expect(shortestPicks(closed)).toEqual([]);
    });

    it("picks the shortest live waits, skipping down, stale and unposted rides", () => {
        expect(shortestPicks(rides, 3).map((r) => r.id)).toEqual(["a", "b"]);
    });
});

describe("feedFreshness", () => {
    it("reports the newest reading and no delay while any ride is fresh", () => {
        const rides = buildRideList(data([{ id: "a", wait: 10, minAgo: 3 }, { id: "b", wait: 10, minAgo: 90 }]), NOW);
        const f = feedFreshness(rides);
        expect(f.latest?.toISOString()).toBe(iso(3));
        expect(f.feedDelayed).toBe(false);
    });

    it("flags the whole feed as delayed when every reading is stale", () => {
        const rides = buildRideList(data([{ id: "a", wait: 10, minAgo: 45 }, { id: "b", wait: 10, minAgo: 90 }]), NOW);
        expect(feedFreshness(rides).feedDelayed).toBe(true);
    });

    it("has nothing to report for an empty list", () => {
        expect(feedFreshness([])).toEqual({ latest: null, feedDelayed: false, resting: false });
    });

    it("treats a closed park with a quiet feed as resting, not delayed", () => {
        // Three hours after the last sweep: everything was closed, one ride was down.
        const night = data([
            { id: "a", wait: 0, status: "CLOSED", minAgo: 180 },
            { id: "b", wait: 0, status: "DOWN", minAgo: 180 },
            { id: "c", wait: 0, status: "REFURBISHMENT", minAgo: 180 },
        ]);
        const rides = buildRideList(night, NOW);
        expect(rides.every((r) => !r.isStale && !r.isOpen)).toBe(true);
        expect(feedFreshness(rides, NOW)).toMatchObject({ feedDelayed: false, resting: true });
    });

    it("still calls it a delay when rides were running, or the quiet runs past a night", () => {
        const stalled = buildRideList(data([{ id: "a", wait: 0, status: "CLOSED", minAgo: 180 }, { id: "b", wait: 20, minAgo: 180 }, { id: "c", wait: 0, status: "DOWN", minAgo: 180 }]), NOW);
        expect(stalled.map((r) => r.isStale)).toEqual([false, true, true]);

        const tooLong = buildRideList(data([{ id: "a", wait: 0, status: "CLOSED", minAgo: CLOSED_QUIET_MS / 60000 + 1 }]), NOW);
        expect(tooLong[0].isStale).toBe(true);
        expect(feedFreshness(tooLong, NOW)).toMatchObject({ feedDelayed: true, resting: false });
    });
});
