import { describe, expect, it } from "vitest";
import type { RideHistoryEntry } from "./types";
import {
    MIN_DAYS_PER_CELL,
    bestTimeAhead,
    buildTypicalProfile,
    dayTypeOf,
    patternForecast,
    smoothedAnomaly,
    rideAdvice,
    roundToPostedStep,
    typicalAt,
    typicalCurve,
    typicalDaySummary,
    usualVerdict,
    type ForecastPoint,
    type TypicalCell,
} from "./typical";

const MIN = 60 * 1000;

/** Pacific wall-clock time on a July date (PDT = UTC-7) as an ISO string. */
function pdt(day: number, hour: number, minute = 0): string {
    return new Date(Date.UTC(2026, 6, day, hour + 7, minute)).toISOString();
}

function sample(day: number, hour: number, minute: number, waitTime: number | null, status = "OPERATING"): RideHistoryEntry {
    return { waitTime, status, snapshotTime: pdt(day, hour, minute) };
}

// July 2026: the 6th–9th and 13th–16th are Mon–Thu; the 10th–12th and 17th–19th are Fri–Sun.
const WEEKDAYS = [6, 7, 8, 9, 13, 14, 15, 16];
const WEEKEND = [10, 11, 12, 17, 18, 19];

/** A day's posted waits as a function of the hour, one sample every 10 minutes from 8 AM to 10 PM. */
function day(d: number, waitAt: (hour: number) => number): RideHistoryEntry[] {
    const out: RideHistoryEntry[] = [];
    for (let h = 8; h < 22; h++) {
        for (let m = 0; m < 60; m += 10) out.push(sample(d, h, m, waitAt(h)));
    }
    return out;
}

/** A ride that runs 20 min in the morning, 60 at midday and 30 at night; weekends add 20. */
const shape = (h: number) => (h < 11 ? 20 : h < 17 ? 60 : 30);
const HISTORY = [
    ...WEEKDAYS.flatMap((d) => day(d, shape)),
    ...WEEKEND.flatMap((d) => day(d, (h) => shape(h) + 20)),
];

describe("dayTypeOf", () => {
    it("treats Fri–Sun as weekend and Mon–Thu as weekday", () => {
        expect([0, 5, 6].map(dayTypeOf)).toEqual(["weekend", "weekend", "weekend"]);
        expect([1, 2, 3, 4].map(dayTypeOf)).toEqual(["weekday", "weekday", "weekday", "weekday"]);
    });
});

describe("buildTypicalProfile", () => {
    const profile = buildTypicalProfile(HISTORY, { windowDays: 28 });

    it("separates weekday and weekend levels in park time", () => {
        // 1 PM Pacific on a Tuesday vs a Saturday.
        expect(typicalAt(profile, new Date(pdt(21, 13, 15)))?.p50).toBe(60);
        expect(typicalAt(profile, new Date(pdt(25, 13, 15)))?.p50).toBe(80);
        expect(profile.days).toEqual({ weekday: 8, weekend: 6 });
    });

    it("leaves hours with no operating samples empty", () => {
        expect(typicalAt(profile, new Date(pdt(21, 3, 0)))).toBeNull();
        expect(typicalAt(profile, new Date(pdt(21, 23, 0)))).toBeNull();
    });

    it("ignores closed samples and null waits (the feed records closures as 0)", () => {
        const withClosures = [
            ...HISTORY,
            ...WEEKDAYS.map((d) => sample(d, 13, 5, 0, "DOWN")),
            ...WEEKDAYS.map((d) => sample(d, 13, 6, null)),
        ];
        expect(typicalAt(buildTypicalProfile(withClosures), new Date(pdt(21, 13, 15)))?.p50).toBe(60);
    });

    it("needs a minimum number of days per cell", () => {
        const thin = WEEKDAYS.slice(0, MIN_DAYS_PER_CELL - 1).flatMap((d) => day(d, shape));
        expect(typicalAt(buildTypicalProfile(thin), new Date(pdt(21, 13, 15)))).toBeNull();
        const enough = WEEKDAYS.slice(0, MIN_DAYS_PER_CELL).flatMap((d) => day(d, shape));
        expect(typicalAt(buildTypicalProfile(enough), new Date(pdt(21, 13, 15)))?.n).toBe(MIN_DAYS_PER_CELL);
    });

    it("can exclude today and everything after it", () => {
        // An absurd reading on the 16th must not leak into a profile built "before the 16th".
        const withSpike = [...HISTORY, ...day(16, () => 500)];
        const profile16 = buildTypicalProfile(withSpike, { beforeDayKey: "2026-07-16" });
        expect(typicalAt(profile16, new Date(pdt(21, 13, 15)))?.p75).toBe(60);
        expect(profile16.days.weekday).toBe(7);
    });

    it("weights each day once, however densely it was sampled", () => {
        // One weekday sampled every minute at 100 must not outvote seven days at 60.
        const dense: RideHistoryEntry[] = [];
        for (let m = 0; m < 30; m++) dense.push(sample(20, 13, m, 100));
        const profileDense = buildTypicalProfile([...HISTORY, ...dense]);
        expect(typicalAt(profileDense, new Date(pdt(21, 13, 15)))?.p50).toBe(60);
    });

    it("interpolates between slot centres", () => {
        // 10:45 centre is 20, 11:15 centre is 60; 11:00 sits halfway.
        expect(typicalAt(profile, new Date(pdt(21, 11, 0)))?.p50).toBe(40);
    });
});

describe("usualVerdict", () => {
    const cell: TypicalCell = { p25: 40, p50: 50, p75: 60, n: 8 };

    it("returns null without a wait or a usual", () => {
        expect(usualVerdict(null, cell)).toBeNull();
        expect(usualVerdict(30, null)).toBeNull();
    });

    it("flags waits outside the normal range", () => {
        expect(usualVerdict(25, cell)).toMatchObject({ kind: "quieter", delta: -25, usual: 50 });
        expect(usualVerdict(80, cell)).toMatchObject({ kind: "busier", delta: 30, usual: 50 });
        expect(usualVerdict(55, cell)?.kind).toBe("typical");
    });

    it("keeps a walk-on a walk-on (0 is a real wait)", () => {
        expect(usualVerdict(0, cell)?.kind).toBe("quieter");
    });

    it("does not call a single 5-minute step unusual on a tight band", () => {
        const tight: TypicalCell = { p25: 44, p50: 45, p75: 46, n: 8 };
        expect(usualVerdict(50, tight)?.kind).toBe("typical");
        expect(usualVerdict(40, tight)?.kind).toBe("typical");
        expect(usualVerdict(60, tight)?.kind).toBe("busier");
    });
});

describe("typicalCurve / typicalDaySummary", () => {
    const profile = buildTypicalProfile(HISTORY);

    it("returns slot-centre points only where there is data", () => {
        const curve = typicalCurve(profile, 2);
        expect(curve[0].minuteOfDay).toBe(8 * 60 + 15);
        expect(curve[curve.length - 1].minuteOfDay).toBe(21 * 60 + 45);
        expect(curve).toHaveLength(28);
    });

    it("summarises the operating window, peak and mid-day quiet spot", () => {
        const summary = typicalDaySummary(profile, 2)!;
        expect(summary.opensAt).toBe(8 * 60);
        expect(summary.closesAt).toBe(22 * 60);
        expect(summary.peak.wait).toBe(60);
        expect(summary.quietest.wait).toBe(20);
    });

    it("is null without a profile", () => {
        expect(typicalDaySummary(null, 2)).toBeNull();
        expect(typicalCurve(undefined, 2)).toEqual([]);
    });
});

describe("patternForecast", () => {
    const profile = buildTypicalProfile(HISTORY);
    // Tuesday the 21st, 2:15 PM: usual is 60, falling to 30 from 5 PM.
    const now = new Date(pdt(21, 14, 15));

    it("returns nothing without a profile, a live wait, or a usual for now", () => {
        expect(patternForecast(null, now, 60)).toEqual([]);
        expect(patternForecast(profile, now, null)).toEqual([]);
        expect(patternForecast(profile, new Date(pdt(21, 3, 0)), 60)).toEqual([]);
    });

    it("on a usual day follows the usual curve", () => {
        const fc = patternForecast(profile, now, 60);
        expect(fc[0].horizonMin).toBe(15);
        expect(fc.find((p) => p.horizonMin === 60)?.wait).toBe(60);
        expect(fc.find((p) => p.horizonMin === 240)?.wait).toBe(30);
    });

    it("carries today's offset forward, fading with the horizon", () => {
        const fc = patternForecast(profile, now, 90); // running 30 over usual
        const at = (h: number) => fc.find((p) => p.horizonMin === h)!;
        const offset = (h: number, usual: number) => at(h).wait - usual;
        expect(offset(15, 60)).toBeGreaterThan(25);
        expect(offset(15, 60)).toBeLessThan(30);
        expect(offset(240, 30)).toBeGreaterThan(0);
        expect(offset(240, 30)).toBeLessThan(offset(60, 60));
    });

    it("smooths the anchor over recent readings instead of trusting one spike", () => {
        // An hour of readings at the usual 60, then a single 90.
        const recent = Array.from({ length: 20 }, (_, i) => ({
            snapshotTime: new Date(now.getTime() - (i + 1) * 3 * MIN).toISOString(),
            waitTime: 60,
            status: "OPERATING",
        })) as RideHistoryEntry[];
        expect(smoothedAnomaly(profile, now, 90, recent)!).toBeLessThan(6);
        expect(smoothedAnomaly(profile, now, 90, [])).toBe(30);
        expect(smoothedAnomaly(profile, now, 90, recent, 0)).toBe(30);

        const spike = patternForecast(profile, now, 90, { recent });
        const sustained = patternForecast(profile, now, 90);
        const at = (fc: ForecastPoint[], h: number) => fc.find((p) => p.horizonMin === h)!.wait;
        // The next point still starts near the posted wait...
        expect(at(spike, 15)).toBeGreaterThan(70);
        // ...but an hour out a lone spike counts for far less than a sustained offset.
        expect(at(spike, 60)).toBeLessThan(at(sustained, 60) - 15);
    });

    it("ignores closed, stale and future readings when smoothing", () => {
        const entry = (minsAgo: number, waitTime: number, status = "OPERATING") =>
            ({ snapshotTime: new Date(now.getTime() - minsAgo * MIN).toISOString(), waitTime, status }) as RideHistoryEntry;
        const recent = [entry(10, 0, "DOWN"), entry(300, 5), entry(-10, 5)];
        expect(smoothedAnomaly(profile, now, 90, recent)).toBe(30);
    });

    it("widens the band with the horizon and never goes below zero", () => {
        const fc = patternForecast(profile, now, 0);
        for (const p of fc) {
            expect(p.lower).toBeGreaterThanOrEqual(0);
            expect(p.lower).toBeLessThanOrEqual(p.wait);
            expect(p.upper).toBeGreaterThanOrEqual(p.wait);
        }
        const width = (p: ForecastPoint) => p.upper - p.lower;
        expect(width(fc[fc.length - 1]) + 1e-9).toBeGreaterThanOrEqual(width(fc[0]));
    });

    it("stops where the ride is usually closed", () => {
        const late = new Date(pdt(21, 20, 0));
        const fc = patternForecast(profile, late, 30);
        expect(fc.length).toBeGreaterThan(0);
        expect(new Date(fc[fc.length - 1].time).getTime()).toBeLessThanOrEqual(new Date(pdt(21, 22, 0)).getTime());
    });
});

function points(waits: number[], band = 4): ForecastPoint[] {
    const t0 = Date.parse(pdt(21, 14, 0));
    return waits.map((wait, i) => ({
        time: new Date(t0 + (i + 1) * 15 * MIN).toISOString(),
        horizonMin: (i + 1) * 15,
        wait,
        lower: wait - band / 2,
        upper: wait + band / 2,
    }));
}

describe("bestTimeAhead", () => {
    it("picks the lowest point when it clearly beats now", () => {
        const best = bestTimeAhead(points([58, 55, 50, 40, 30, 35]), 60)!;
        expect(best.wait).toBe(30);
        expect(best.horizonMin).toBe(75);
        expect(best.saves).toBe(30);
    });

    it("says nothing when the saving is small", () => {
        expect(bestTimeAhead(points([58, 56, 55, 54]), 60)).toBeNull();
    });

    it("says nothing when the saving is inside the forecast's own uncertainty", () => {
        expect(bestTimeAhead(points([55, 50, 45, 45], 30), 60)).toBeNull();
    });

    it("ignores the first half hour, where the live number is the better guide", () => {
        expect(bestTimeAhead(points([10, 60, 60, 60]), 60)).toBeNull();
    });
});

describe("rideAdvice", () => {
    it("needs a live wait and a forecast", () => {
        expect(rideAdvice([], 30)).toBeNull();
        expect(rideAdvice(points([30, 30]), null)).toBeNull();
    });

    it("recommends waiting for a clearly better window", () => {
        const advice = rideAdvice(points([58, 55, 50, 40, 30, 35]), 60)!;
        expect(advice.kind).toBe("wait");
        expect(advice.at).toBeDefined();
        expect(advice.detail).toContain("30 min");
    });

    it("recommends going now when the line is about to climb", () => {
        // Eight points reach +120 min; the ninth (+135, 90 min) is past the 2 h look-ahead.
        const advice = rideAdvice(points([32, 40, 50, 60, 62, 64, 65, 65, 90]), 30)!;
        expect(advice.kind).toBe("go");
        expect(advice.detail).toContain("65 min");
    });

    it("describes an uncertain dip without recommending the wait", () => {
        // Falls 15 min, but the band (30 wide) is wider than the saving.
        const advice = rideAdvice(points([58, 52, 48, 45, 45], 30), 60)!;
        expect(advice.kind).toBe("steady");
        expect(advice.title).toBe("No clear reason to wait");
        expect(advice.detail).toContain("45 min");
    });

    it("does not call a slow build flat", () => {
        // +12 only at the 3 h mark: past the "go now" look-ahead, but not steady either.
        const waits = [60, 60, 61, 61, 62, 63, 64, 66, 68, 70, 71, 72];
        const advice = rideAdvice(points(waits), 60)!;
        expect(advice.kind).toBe("steady");
        expect(advice.detail).toContain("more likely to build");
    });

    it("reports steady otherwise", () => {
        expect(rideAdvice(points([32, 31, 30, 33, 34]), 30)?.kind).toBe("steady");
    });
});

describe("roundToPostedStep", () => {
    it("rounds to 5-minute steps and floors at zero", () => {
        expect(roundToPostedStep(42.4)).toBe(40);
        expect(roundToPostedStep(42.6)).toBe(45);
        expect(roundToPostedStep(-3)).toBe(0);
    });
});
