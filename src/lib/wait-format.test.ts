import { describe, expect, it } from "vitest";
import type { RideHistoryEntry } from "./types";
import { formatDateToChartAxis } from "./utils";
import {
    measuredMeta,
    pacificDayHistory,
    rideStats,
    sparkPath,
    statusMeta,
    trendInfo,
    waitColor,
    waitLabel,
} from "./wait-format";

// Fixed reference instant (10:00 AM Pacific, July) so formatted times are stable.
const T0 = Date.parse("2026-07-15T17:00:00Z");

/** ISO timestamp `min` minutes after T0. */
function at(min: number): string {
    return new Date(T0 + min * 60 * 1000).toISOString();
}

/** History entry helper. `status` omitted = legacy row (trusted as operating). */
function h(min: number, waitTime: number | null, status?: string): RideHistoryEntry {
    return { waitTime, status, snapshotTime: at(min) };
}

/** Expected stat-card time string for the sample at `min`. */
function fmt(min: number): string {
    return formatDateToChartAxis(new Date(T0 + min * 60 * 1000));
}

describe("waitColor", () => {
    it("maps thresholds: null down, <=20 open, <=45 moderate, >45 busy", () => {
        expect(waitColor(null)).toBe("var(--down)");
        expect(waitColor(undefined)).toBe("var(--down)");
        expect(waitColor(0)).toBe("var(--open)");
        expect(waitColor(20)).toBe("var(--open)");
        expect(waitColor(21)).toBe("var(--mod)");
        expect(waitColor(45)).toBe("var(--mod)");
        expect(waitColor(46)).toBe("var(--busy)");
    });
});

describe("statusMeta", () => {
    it("OPERATING with a wait is open", () => {
        const m = statusMeta("OPERATING", 25);
        expect(m.isOpen).toBe(true);
        expect(m.label).toBe("Open");
    });

    it("OPERATING with a null wait shows Open label but isOpen false", () => {
        const m = statusMeta("OPERATING", null);
        expect(m.isOpen).toBe(false);
        expect(m.label).toBe("Open");
    });

    it("gives each non-operating status its own label, never open", () => {
        const cases: [string | null | undefined, string, string][] = [
            ["DOWN", "down", "Temporarily down"],
            ["CLOSED", "closed", "Closed"],
            ["REFURBISHMENT", "refurb", "Refurbishment"],
            [null, "unknown", "Unavailable"],
            [undefined, "unknown", "Unavailable"],
        ];
        for (const [status, kind, label] of cases) {
            const m = statusMeta(status, 25);
            expect(m.isOpen).toBe(false);
            expect(m.kind).toBe(kind);
            expect(m.label).toBe(label);
        }
    });

    it("a stale reading is 'delayed' whatever the feed last said", () => {
        const m = statusMeta("OPERATING", 25, { stale: true });
        expect(m.isOpen).toBe(false);
        expect(m.kind).toBe("delayed");
        expect(m.label).toBe("Data delayed");
    });
});

describe("waitLabel", () => {
    it("shows the wait only while operating with a numeric wait", () => {
        expect(waitLabel("OPERATING", 25)).toBe("25");
        expect(waitLabel("OPERATING", 0)).toBe("0");
        expect(waitLabel("OPERATING", null)).toBe("—");
        expect(waitLabel("DOWN", 25)).toBe("—");
        expect(waitLabel(undefined, 25)).toBe("—");
    });
});

describe("measuredMeta", () => {
    it("returns null when there is no measured value", () => {
        expect(measuredMeta(30, null)).toBeNull();
        expect(measuredMeta(30, undefined)).toBeNull();
    });

    it("labels a measured value with no posted wait as crowd measured", () => {
        expect(measuredMeta(null, 22)).toEqual({
            value: 22,
            label: "crowd measured",
            color: "var(--ink-2)",
        });
    });

    it("within 5 minutes reads as matching the sign", () => {
        expect(measuredMeta(30, 33)?.label).toBe("matches posted");
        expect(measuredMeta(30, 25)?.label).toBe("matches posted");
    });

    it("within 15% reads as matching the sign even beyond 5 minutes", () => {
        expect(measuredMeta(100, 112)?.label).toBe("matches posted");
    });

    it("shorter than posted is good news", () => {
        expect(measuredMeta(30, 20)).toEqual({
            value: 20,
            label: "~10m shorter",
            color: "var(--open)",
        });
    });

    it("longer than posted is a warning", () => {
        expect(measuredMeta(30, 45)).toEqual({
            value: 45,
            label: "~15m longer",
            color: "var(--busy)",
        });
    });

    it("a real line behind a posted walk-on reads as longer, not matching", () => {
        expect(measuredMeta(0, 20)).toEqual({
            value: 20,
            label: "~20m longer",
            color: "var(--busy)",
        });
        // A genuinely short measured wait still matches via the 5-minute check.
        expect(measuredMeta(0, 4)?.label).toBe("matches posted");
    });
});

describe("rideStats — numericValues filtering", () => {
    it("returns hasData false for empty or all-closed history", () => {
        expect(rideStats([]).hasData).toBe(false);
        expect(rideStats([h(0, null), h(10, null)]).hasData).toBe(false);
        expect(rideStats([h(0, 0, "DOWN"), h(10, 0, "CLOSED")]).hasData).toBe(false);
    });

    it("excludes closed-ride 0s from the average but keeps legacy rows", () => {
        const stats = rideStats([
            h(0, 30, "OPERATING"),
            h(10, 0, "DOWN"), // feed records closures as 0 — must not drag avg
            h(20, 20, "OPERATING"),
            h(30, 10), // legacy row without status is trusted
        ]);
        expect(stats.hasData).toBe(true);
        expect(stats.avg).toBe(20); // (30+20+10)/3, the DOWN 0 excluded
        expect(stats.current).toBe(10);
        expect(stats.peak).toBe(30);
        expect(stats.peakTime).toBe(fmt(0));
    });

    it("keeps a genuine operating walk-on 0", () => {
        const stats = rideStats([h(0, 5, "OPERATING"), h(10, 0, "OPERATING")]);
        expect(stats.hasData).toBe(true);
        expect(stats.current).toBe(0);
    });

    it("a single sample yields stats but hasData false", () => {
        const stats = rideStats([h(0, 15, "OPERATING")]);
        expect(stats.hasData).toBe(false);
        expect(stats.current).toBe(15);
        expect(stats.avg).toBe(15);
        expect(stats.peak).toBe(15);
    });
});

describe("rideStats — bestWindow", () => {
    it("picks the quietest sustained stretch, not a lone glitchy 0", () => {
        // 10-min cadence: a sustained low stretch mid-morning (10/12/10) and a
        // stray glitch 0 later. The glitch's window mean is ~27, so it loses.
        const stats = rideStats([
            h(0, 40),
            h(10, 40),
            h(20, 10),
            h(30, 12),
            h(40, 10),
            h(50, 40),
            h(60, 0), // glitch
            h(70, 40),
        ]);
        expect(stats.best).toBe(11); // round((10+12+10)/3)
        expect(stats.bestTime).toBe(fmt(30)); // centre of the quiet stretch
        expect(stats.bestTime).not.toBe(fmt(60)); // not the glitch
    });

    it("falls back to the lowest single reading when data is too sparse", () => {
        // 60-min gaps: no sample has a neighbour within ±15 min, so every
        // window is single-sample and the sparse fallback applies.
        const stats = rideStats([h(0, 50), h(60, 20), h(120, 35)]);
        expect(stats.best).toBe(20);
        expect(stats.bestTime).toBe(fmt(60));
    });

    it("rounds the window mean", () => {
        const stats = rideStats([h(0, 10), h(10, 11), h(20, 11)]);
        // Best window is idx1's full window: (10+11+11)/3 = 10.67 → 11
        expect(stats.best).toBe(11);
    });
});

describe("trendInfo", () => {
    it("returns null with fewer than two operating samples", () => {
        expect(trendInfo([])).toBeNull();
        expect(trendInfo([h(0, 20, "OPERATING")])).toBeNull();
        expect(trendInfo([h(0, 20, "DOWN"), h(10, 25, "DOWN")])).toBeNull();
    });

    it("flags a rising line vs ~30 minutes earlier", () => {
        const t = trendInfo([h(0, 20), h(10, 22), h(20, 26), h(30, 30)]);
        expect(t).toMatchObject({ dir: "up", delta: 10, pct: 50, label: "Up 10 min", rot: 0 });
    });

    it("flags a falling line", () => {
        const t = trendInfo([h(0, 30), h(10, 28), h(20, 24), h(30, 20)]);
        expect(t).toMatchObject({ dir: "down", delta: -10, pct: -33, label: "Down 10 min", rot: 180 });
    });

    it("holds steady when the change is under one posted step", () => {
        const t = trendInfo([h(0, 30), h(10, 30), h(20, 31), h(30, 31)]);
        expect(t).toMatchObject({ dir: "flat", label: "Holding steady", rot: 90 });
    });

    it("holds steady when no sample lands near the 30-minute lookback", () => {
        // Only 5 minutes of history: the closest point to t-30min is 25 min
        // off target, outside the [15, 45] window.
        const t = trendInfo([h(0, 10), h(5, 40)]);
        expect(t).toMatchObject({ dir: "flat", label: "Holding steady" });
    });

    it("reports minutes from a walk-on baseline without dividing by zero", () => {
        const t = trendInfo([h(0, 0, "OPERATING"), h(30, 30, "OPERATING")]);
        expect(t).toMatchObject({ dir: "up", delta: 30, pct: 0, label: "Up 30 min" });
    });

    it("ignores closed samples when picking the baseline", () => {
        // The DOWN 0 at t-30 is excluded; baseline becomes the operating 20.
        const t = trendInfo([
            h(0, 0, "DOWN"),
            h(2, 20, "OPERATING"),
            h(15, 24, "OPERATING"),
            h(30, 30, "OPERATING"),
        ]);
        expect(t).toMatchObject({ dir: "up", pct: 50 });
    });
});

describe("sparkPath", () => {
    it("returns empty for insufficient data", () => {
        expect(sparkPath([])).toBe("");
        expect(sparkPath([h(0, 10)])).toBe("");
    });

    it("returns empty when only one sample falls in the last 30 minutes", () => {
        expect(sparkPath([h(0, 10), h(60, 20), h(120, 30)])).toBe("");
    });

    it("builds a path over the samples within 30 minutes of the latest", () => {
        const d = sparkPath([h(0, 10), h(10, 20), h(20, 15), h(30, 25)]);
        expect(d.startsWith("M")).toBe(true);
        expect(d.match(/L/g)).toHaveLength(3); // all four points are recent
    });

    it("drops closed samples before building the path", () => {
        const d = sparkPath([h(0, 10), h(10, 0, "DOWN"), h(20, 15), h(30, 25)]);
        expect(d.match(/L/g)).toHaveLength(2);
    });
});

describe("pacificDayHistory", () => {
    // T0 is 10:00 AM Pacific on 2026-07-15 (17:00 UTC).
    it("keeps only samples from the current Pacific day, sorted oldest first", () => {
        const now = new Date(T0 + 60 * 60 * 1000); // 11:00 AM PT
        const out = pacificDayHistory([h(30, 25), h(-24 * 60, 50), h(0, 20)], now);
        expect(out.map((e) => e.waitTime)).toEqual([20, 25]);
    });

    it("uses the Pacific date, not the UTC date", () => {
        // 11:30 PM PT on Jul 15 is already Jul 16 in UTC; it still belongs to
        // Jul 15's park day, and 12:30 AM PT on Jul 16 does not.
        const now = new Date(T0 + 13.5 * 60 * 60 * 1000); // 11:30 PM PT Jul 15
        const lateSameDay = h(13 * 60, 40); // 11:00 PM PT Jul 15 (06:00 UTC Jul 16)
        const nextDay = h(14.5 * 60, 10); // 12:30 AM PT Jul 16
        expect(pacificDayHistory([lateSameDay, nextDay], now)).toEqual([lateSameDay]);
    });

    it("drops unparseable timestamps and tolerates empty input", () => {
        const now = new Date(T0);
        expect(pacificDayHistory([{ waitTime: 5, snapshotTime: "not-a-date" }], now)).toEqual([]);
        expect(pacificDayHistory([], now)).toEqual([]);
    });
});
