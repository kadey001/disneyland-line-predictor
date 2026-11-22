import { describe, expect, it } from "vitest";
import { calculateWaitTimeTrends } from "./trend-calculator";
import type { RideHistoryEntry } from "./types";

// Mid-day Pacific base (10:00 AM PDT) — safely inside park hours.
const MIDDAY = Date.parse("2026-07-15T17:00:00Z");

function entry(baseMs: number, min: number, waitTime: number | null): RideHistoryEntry {
    return { waitTime, snapshotTime: new Date(baseMs + min * 60 * 1000).toISOString() };
}

describe("calculateWaitTimeTrends", () => {
    it("returns [] for empty or single-entry history", () => {
        expect(calculateWaitTimeTrends([])).toEqual([]);
        expect(calculateWaitTimeTrends([entry(MIDDAY, 0, 10)])).toEqual([]);
        expect(
            calculateWaitTimeTrends(undefined as unknown as RideHistoryEntry[]),
        ).toEqual([]);
    });

    it("computes deltas between consecutive entries with start/end times", () => {
        const history = [entry(MIDDAY, 0, 10), entry(MIDDAY, 10, 15), entry(MIDDAY, 20, 12)];
        const trends = calculateWaitTimeTrends(history);
        expect(trends).toHaveLength(2);
        expect(trends[0].trend).toBe(5);
        expect(trends[0].startTime).toEqual(new Date(history[0].snapshotTime));
        expect(trends[0].endTime).toEqual(new Date(history[1].snapshotTime));
        expect(trends[1].trend).toBe(-3);
    });

    it("filters out snapshots before 8 AM Pacific", () => {
        // 14:00Z in July = 7:00 AM PDT (filtered); 15:00Z = 8:00 AM PDT (kept).
        const sevenAm = Date.parse("2026-07-15T14:00:00Z");
        const trends = calculateWaitTimeTrends([
            entry(sevenAm, 0, 5), // 7:00 AM — outside park hours
            entry(sevenAm, 60, 30), // 8:00 AM — kept
            entry(sevenAm, 70, 35),
        ]);
        // Filter-then-pair: no bogus 5→30 trend spanning the filtered entry.
        expect(trends).toHaveLength(1);
        expect(trends[0].trend).toBe(5);
        expect(trends[0].startTime).toEqual(new Date(sevenAm + 60 * 60 * 1000));
    });

    it("skips pairs across a closure (null wait) without breaking the chain", () => {
        const trends = calculateWaitTimeTrends([
            entry(MIDDAY, 0, 10),
            entry(MIDDAY, 10, 20),
            entry(MIDDAY, 20, null), // closed snapshot
            entry(MIDDAY, 30, 30),
            entry(MIDDAY, 40, 40),
        ]);
        // (10→20) and (30→40); both pairs touching the null are skipped.
        expect(trends.map((t) => t.trend)).toEqual([10, 10]);
    });

    it("treats a non-operating snapshot as a closure even when its wait is 0", () => {
        const at = (min: number, waitTime: number, status: string): RideHistoryEntry => ({ ...entry(MIDDAY, min, waitTime), status });
        const trends = calculateWaitTimeTrends([
            at(0, 0, "CLOSED"), // the feed records a closed ride as 0
            at(10, 20, "OPERATING"),
            at(20, 30, "OPERATING"),
            at(30, 0, "DOWN"),
            at(40, 25, "OPERATING"),
        ]);
        // Only 20→30 is a real change; 0→20, 30→0 and 0→25 are the ride opening/stopping.
        expect(trends.map((t) => t.trend)).toEqual([10]);
    });

    it("returns [] when every pair touches a null", () => {
        expect(
            calculateWaitTimeTrends([
                entry(MIDDAY, 0, 10),
                entry(MIDDAY, 10, null),
                entry(MIDDAY, 20, 20),
            ]),
        ).toEqual([]);
    });

    it("accepts Date objects as snapshot times", () => {
        const history = [
            { waitTime: 10, snapshotTime: new Date(MIDDAY) },
            { waitTime: 25, snapshotTime: new Date(MIDDAY + 10 * 60 * 1000) },
        ] as unknown as RideHistoryEntry[];
        const trends = calculateWaitTimeTrends(history);
        expect(trends).toHaveLength(1);
        expect(trends[0].trend).toBe(15);
    });
});
