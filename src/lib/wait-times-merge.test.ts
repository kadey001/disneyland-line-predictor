import { describe, expect, it } from "vitest";
import type { WaitTimesResponse } from "./types";
import { HISTORY_RETENTION_MS, mergeWaitTimesData, normalizeResponse } from "./wait-times-merge";

const NOW = Date.parse("2026-07-15T20:00:00Z");
const iso = (minAgo: number) => new Date(NOW - minAgo * 60000).toISOString();

function response(partial: Partial<WaitTimesResponse>): WaitTimesResponse {
    return { liveWaitTime: [], attractionAtlas: [], groupedRidesHistory: {}, ...partial };
}

const live = (rideId: string, waitTime: number | null, minAgo: number, status = "OPERATING") => ({
    rideId,
    rideName: rideId,
    waitTime,
    status,
    lastUpdated: iso(minAgo),
});

const hist = (waitTime: number | null, minAgo: number) => ({ waitTime, status: "OPERATING", snapshotTime: iso(minAgo) });

describe("normalizeResponse", () => {
    it("strips cache metadata and sorts history oldest first", () => {
        const out = normalizeResponse({
            ...response({ groupedRidesHistory: { a: [hist(30, 0), hist(10, 20), hist(20, 10)] } }),
            _cachedAt: iso(0),
            _fromCache: true,
        });
        expect(out).not.toHaveProperty("_cachedAt");
        expect(out).not.toHaveProperty("_fromCache");
        expect(out.groupedRidesHistory.a.map((h) => h.waitTime)).toEqual([10, 20, 30]);
    });

    it("tolerates missing sections and unparseable timestamps", () => {
        const out = normalizeResponse({ groupedRidesHistory: { a: [{ waitTime: 5, snapshotTime: "nope" }, hist(10, 5)] } } as unknown as WaitTimesResponse);
        expect(out.liveWaitTime).toEqual([]);
        expect(out.attractionAtlas).toEqual([]);
        expect(out.groupedRidesHistory.a).toHaveLength(1);
    });

    it("reads a running ride's 0-minute wait as none posted, live and in history", () => {
        const out = normalizeResponse(response({
            liveWaitTime: [live("a", 0, 1), live("b", 5, 1), live("c", 0, 1, "CLOSED")],
            groupedRidesHistory: { a: [hist(0, 10), hist(30, 5)] },
        }));
        expect(out.liveWaitTime.map((l) => l.waitTime)).toEqual([null, 5, 0]);
        expect(out.groupedRidesHistory.a.map((h) => h.waitTime)).toEqual([null, 30]);
        expect(out.groupedRidesHistory.a[0].status).toBe("OPERATING");
    });
});

describe("mergeWaitTimesData", () => {
    it("returns the new data when there is nothing to merge into", () => {
        const next = response({ liveWaitTime: [live("a", 10, 1)] });
        expect(mergeWaitTimesData(null, next, NOW)).toBe(next);
    });

    it("keeps the newer live reading per ride and adds rides that appear later", () => {
        const prev = response({ liveWaitTime: [live("a", 10, 6), live("b", 20, 3)] });
        const next = response({ liveWaitTime: [live("a", 15, 3), live("b", 99, 6), live("c", 5, 3)] });
        const merged = mergeWaitTimesData(prev, next, NOW);
        const byId = Object.fromEntries(merged.liveWaitTime.map((l) => [l.rideId, l.waitTime]));
        expect(byId).toEqual({ a: 15, b: 20, c: 5 });
    });

    it("replaces a stale live reading even with an older-stamped one", () => {
        const prev = response({ liveWaitTime: [live("a", 10, 30)] });
        const next = response({ liveWaitTime: [live("a", 0, 40, "CLOSED")] });
        expect(mergeWaitTimesData(prev, next, NOW).liveWaitTime[0].status).toBe("CLOSED");
    });

    it("unions history by snapshot time without duplicating", () => {
        const prev = response({ groupedRidesHistory: { a: [hist(10, 20), hist(20, 10)] } });
        const next = response({ groupedRidesHistory: { a: [hist(25, 10), hist(30, 0)] } });
        expect(mergeWaitTimesData(prev, next, NOW).groupedRidesHistory.a.map((h) => h.waitTime)).toEqual([10, 25, 30]);
    });

    it("does not shrink a ride's long history when a short overview poll arrives", () => {
        const fullDay = Array.from({ length: 24 }, (_, i) => hist(i, (24 - i) * 60));
        const prev = response({ groupedRidesHistory: { a: fullDay } });
        const overview = response({ groupedRidesHistory: { a: [hist(99, 0)], b: [hist(5, 0)] } });
        const merged = mergeWaitTimesData(prev, overview, NOW);
        expect(merged.groupedRidesHistory.a).toHaveLength(25);
        expect(merged.groupedRidesHistory.b).toHaveLength(1);
    });

    it("drops history past the retention window so a long-lived tab stays bounded", () => {
        const ancient = (HISTORY_RETENTION_MS / 60000) + 60;
        const prev = response({ groupedRidesHistory: { a: [hist(1, ancient), hist(2, 60)] } });
        const merged = mergeWaitTimesData(prev, response({ groupedRidesHistory: { a: [hist(3, 0)] } }), NOW);
        expect(merged.groupedRidesHistory.a.map((h) => h.waitTime)).toEqual([2, 3]);
    });

    it("keeps supplementary series for rides the new payload omits", () => {
        const pred = (minAhead: number, predictedWait: number) => ({
            targetTime: new Date(NOW + minAhead * 60000).toISOString(),
            horizonMin: minAhead,
            predictedWait,
            lowerWait: predictedWait - 5,
            upperWait: predictedWait + 5,
            modelVersion: "test",
        });
        const measured = (minAgo: number) => ({ bucketStart: iso(minAgo), waitP50: 20, waitP25: 15, waitP75: 25, sampleCount: 4, meanConfidence: 0.8 });
        const prev = response({
            groupedPredictions: { a: [pred(30, 40)], b: [pred(30, 10)] },
            groupedMeasuredWaits: { a: [measured(60), measured(30)] },
        });
        const next = response({
            groupedPredictions: { a: [pred(45, 55)] },
            groupedMeasuredWaits: { a: [measured(30), measured(0)] },
        });
        const merged = mergeWaitTimesData(prev, next, NOW);
        // A ride's forecast curve is replaced by the newer run, not unioned with it…
        expect(merged.groupedPredictions?.a.map((p) => p.predictedWait)).toEqual([55]);
        // …and a ride the payload doesn't mention keeps what it had.
        expect(merged.groupedPredictions?.b).toHaveLength(1);
        expect(merged.groupedMeasuredWaits?.a).toHaveLength(3);
    });

    it("does not invent supplementary series the API never sent", () => {
        const merged = mergeWaitTimesData(response({}), response({}), NOW);
        expect(merged).not.toHaveProperty("groupedPredictions");
        expect(merged).not.toHaveProperty("groupedMeasuredWaits");
    });

    it("keeps the atlas when a payload arrives without one", () => {
        const atlas = [{ parkId: "p", parkName: "Disneyland Park", rides: [{ rideId: "a", rideName: "A" }] }];
        const merged = mergeWaitTimesData(response({ attractionAtlas: atlas }), response({}), NOW);
        expect(merged.attractionAtlas).toEqual(atlas);
    });
});
