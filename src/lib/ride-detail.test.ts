import { describe, expect, it } from "vitest";
import {
    firstHourRange,
    forecastAt,
    formatWaitRange,
    hoursAhead,
    openingInfo,
    outlookModel,
    outlookRows,
    postedAt,
    postedSeries,
    postedSpanMin,
    rangeSummary,
    runEnd,
    shorterNearby,
    timeTicks,
    todayVersusUsual,
    waitScale,
} from "./ride-detail";
import type { RideVM } from "./ride-list";
import { SLOTS_PER_DAY, type ForecastPoint, type TypicalCell, type TypicalProfile } from "./typical";
import type { RideHistoryEntry } from "./types";

// Monday 2026-12-07; Pacific midnight is 08:00 UTC.
const MIDNIGHT = Date.parse("2026-12-07T08:00:00Z");
const at = (h: number, m = 0) => new Date(MIDNIGHT + (h * 60 + m) * 60000);
const sample = (h: number, m: number, waitTime: number | null, status = "OPERATING"): RideHistoryEntry => ({ waitTime, status, snapshotTime: at(h, m).toISOString() });

/** Open from `open` to `close` (hours), flat at `p50` ± 5. */
function cells(open: number, close: number, p50: number): (TypicalCell | null)[] {
    return Array.from({ length: SLOTS_PER_DAY }, (_, i) => (i >= open * 2 && i < close * 2 ? { p25: p50 - 5, p50, p75: p50 + 5, n: 10 } : null));
}
const profile: TypicalProfile = { windowDays: 28, days: { weekday: 16, weekend: 12 }, weekday: cells(8, 23, 40), weekend: cells(9, 24, 60) };

const forecast = (now: Date, waits: number[]): ForecastPoint[] =>
    waits.map((wait, i) => ({ time: new Date(now.getTime() + (i + 1) * 30 * 60000).toISOString(), horizonMin: (i + 1) * 30, wait, lower: wait - 6, upper: wait + 6 }));

describe("formatWaitRange", () => {
    it("rounds to posted steps and collapses an empty range", () => {
        expect(formatWaitRange(38.2, 54)).toBe("40–55 min");
        expect(formatWaitRange(39, 41)).toBe("about 40 min");
    });
});

describe("hoursAhead", () => {
    it("reads the forecast at whole hours, in posted steps", () => {
        const now = at(13, 30);
        const hours = hoursAhead(forecast(now, [42, 48, 52, 58]), 40, now);
        expect(hours.map((h) => new Date(h.t).toISOString())).toEqual([at(14).toISOString(), at(15).toISOString()]);
        expect(hours[0]).toMatchObject({ wait: 40, lower: 35, upper: 50 });
    });
    it("skips an hour that is about to strike", () => {
        const now = at(13, 50);
        expect(hoursAhead(forecast(now, [40, 40, 40, 40]), 40, now)[0].t).toBe(at(15).getTime());
    });
    it("is empty without a live wait or a forecast", () => {
        expect(hoursAhead(forecast(at(13), [40, 40]), null, at(13))).toEqual([]);
        expect(hoursAhead([], 40, at(13))).toEqual([]);
    });
});

describe("forecastAt", () => {
    const line = [{ t: 0, wait: 10, lower: 10, upper: 10 }, { t: 10, wait: 20, lower: 15, upper: 25 }];
    it("interpolates inside the window and refuses to extrapolate", () => {
        expect(forecastAt(line, 5)).toMatchObject({ wait: 15, lower: 12.5, upper: 17.5 });
        expect(forecastAt(line, 0)?.wait).toBe(10);
        expect(forecastAt(line, 11)).toBeNull();
        expect(forecastAt(line.slice(0, 1), 0)).toBeNull();
    });
});

describe("openingInfo", () => {
    it("points at today's opening before it, and tomorrow's after close", () => {
        expect(openingInfo(profile, at(7))).toMatchObject({ phase: "before", opensAt: 480 });
        expect(openingInfo(profile, at(12))).toMatchObject({ phase: "during", closesAt: 23 * 60 });
        expect(openingInfo(profile, at(23, 30))).toMatchObject({ phase: "after", opensAt: 480 });
    });
    it("uses the next day's own pattern (Thursday night looks ahead to Friday)", () => {
        const thursdayNight = new Date(at(23, 30).getTime() + 3 * 24 * 3600_000);
        expect(openingInfo(profile, thursdayNight)).toMatchObject({ phase: "after", opensAt: 540, firstHour: { lower: 55, upper: 65 } });
    });
    it("counts the hours after midnight as the night before", () => {
        expect(openingInfo(profile, at(25))).toMatchObject({ phase: "after", opensAt: 480 });
    });
    it("is null without a usable profile", () => {
        expect(openingInfo(null, at(7))).toBeNull();
        expect(firstHourRange([], 480)).toBeNull();
    });
});

describe("todayVersusUsual", () => {
    const usual = cells(8, 23, 40);
    it("averages the gap to usual in posted steps", () => {
        const today = [0, 20, 40, 60].map((m) => sample(10, m, 58));
        expect(todayVersusUsual(today, usual, MIDNIGHT)).toBe(20);
        expect(Object.is(todayVersusUsual([0, 20, 40, 60].map((m) => sample(10, m, 39)), usual, MIDNIGHT), 0)).toBe(true);
    });
    it("stays quiet on too few readings, too short a span, or none while running", () => {
        expect(todayVersusUsual([sample(8, 0, 90), sample(9, 30, 90)], usual, MIDNIGHT)).toBeNull();
        expect(todayVersusUsual([0, 3, 6, 9, 12].map((m) => sample(8, m, 90)), usual, MIDNIGHT)).toBeNull();
        expect(todayVersusUsual([0, 20, 40, 60].map((m) => sample(8, m, 0, "DOWN")), usual, MIDNIGHT)).toBeNull();
    });
});

describe("postedSpanMin", () => {
    it("measures first to last posted wait, ignoring time spent down", () => {
        expect(postedSpanMin([sample(8, 0, 0, "CLOSED"), sample(8, 5, 10), sample(8, 50, 20), sample(9, 0, 0, "DOWN")])).toBe(45);
        expect(postedSpanMin([sample(8, 5, 10)])).toBe(0);
    });
});

describe("shorterNearby", () => {
    const ride = (id: string, waitTime: number | null, over: Partial<RideVM> = {}) => ({ id, name: id, parkName: "A", isOpen: true, waitTime, ...over }) as RideVM;
    const here = ride("here", 50);
    const rides = [here, ride("a", 45), ride("b", 40), ride("c", 5), ride("d", 20), ride("e", 10), ride("other-park", 5, { parkName: "B" }), ride("shut", 0, { isOpen: false })];
    it("keeps to running rides in the same park that are clearly shorter", () => {
        expect(shorterNearby(rides, here).map((r) => r.id)).toEqual(["c", "e", "d"]);
        expect(shorterNearby(rides, here, 9).map((r) => r.id)).toEqual(["c", "e", "d", "b"]);
    });
    it("offers anything running when this ride isn't", () => {
        expect(shorterNearby(rides, ride("here", 0, { isOpen: false }), 9)).toHaveLength(5);
    });
});

describe("postedSeries", () => {
    const history = [sample(8, 0, 0, "CLOSED"), sample(8, 3, 10), sample(8, 6, 15), sample(8, 9, 0, "DOWN"), sample(8, 12, 0, "DOWN"), sample(8, 15, 20), sample(9, 30, 30)];
    const series = postedSeries(history, at(12).getTime());
    it("breaks the line at a stop and at a hole in the data", () => {
        expect(series.runs.map((r) => r.map((p) => p.wait))).toEqual([[10, 15], [20], [30]]);
        expect(series.downs).toEqual([{ from: at(8, 9).getTime(), to: at(8, 15).getTime() }]);
    });
    it("reads the wait showing at a moment, never bridging a stop", () => {
        expect(postedAt(series, at(8, 7).getTime())).toBe(15);
        expect(postedAt(series, at(8, 10).getTime())).toBeNull();
        expect(postedAt(series, at(8, 20).getTime())).toBe(20);
        expect(postedAt(series, at(9, 0).getTime())).toBeNull();
    });
    it("holds the last reading until the stop, or until now while still running", () => {
        expect(runEnd(series, 0, at(9, 35).getTime())).toBe(at(8, 9).getTime());
        expect(runEnd(series, 2, at(9, 35).getTime())).toBe(at(9, 35).getTime());
        expect(runEnd(series, 2, null)).toBe(at(9, 30).getTime());
        expect(runEnd(series, 2, at(12).getTime())).toBe(at(9, 30).getTime());
    });
    it("summarises the range without counting a stop as a change", () => {
        expect(rangeSummary(series)).toMatchObject({ readings: 4, low: 10, high: 30, changes: 1 });
        expect(rangeSummary(postedSeries([sample(8, 0, 0, "CLOSED")], at(12).getTime()))).toBeNull();
    });
});

describe("chart scales", () => {
    it("always clears the peak with round ticks", () => {
        for (const peak of [0, 5, 20, 40, 41, 90, 105, 150, 240]) {
            const s = waitScale(peak);
            expect(s.max).toBeGreaterThan(peak);
            expect(s.ticks[s.ticks.length - 1]).toBe(s.max);
            expect(s.ticks.length).toBeLessThanOrEqual(7);
        }
    });
    it("puts ticks on the clock and respects the limit", () => {
        const ticks = timeTicks(at(8, 7).getTime(), at(24).getTime(), MIDNIGHT, 5);
        expect(ticks[0]).toBe(at(12).getTime());
        expect(ticks.length).toBeLessThanOrEqual(5);
        expect(timeTicks(at(11, 3).getTime(), at(12, 3).getTime(), MIDNIGHT, 5)[0]).toBe(at(11, 15).getTime());
    });
});

describe("outlookModel", () => {
    const now = at(13, 30);
    const today = [sample(13, 0, 40), sample(13, 15, 45), sample(13, 30, 45)];
    const model = outlookModel({ today, cells: cells(8, 23, 40), forecast: forecast(now, [50, 70]), currentWait: 45, now, midnight: MIDNIGHT })!;
    it("spans the usual day and scales to the tallest band", () => {
        expect(model.start).toBe(at(8).getTime());
        expect(model.end).toBe(at(23).getTime());
        expect(model.peak).toBe(76);
        expect(model.forecast[0]).toMatchObject({ t: now.getTime(), wait: 45 });
    });
    it("reads out as hourly rows: posted behind now, forecast ahead", () => {
        const rows = outlookRows(model, cells(8, 23, 40), MIDNIGHT, now);
        expect(rows.find((r) => r.t === at(13).getTime())).toMatchObject({ posted: 40, forecast: null, usual: "35–45 min" });
        expect(rows.find((r) => r.t === at(14).getTime())).toMatchObject({ posted: null, forecast: "~50 min", forecastRange: "45–55 min" });
        expect(rows.find((r) => r.t === at(20).getTime())).toMatchObject({ posted: null, forecast: null });
    });
    it("is null when there is nothing to draw", () => {
        expect(outlookModel({ today: [], cells: [], forecast: [], currentWait: null, now, midnight: MIDNIGHT })).toBeNull();
    });
});
