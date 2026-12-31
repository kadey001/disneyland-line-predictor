import { describe, expect, it } from "vitest";
import type { RideVM } from "./ride-list";
import type { RideHistoryEntry } from "./types";
import { SLOTS_PER_DAY, type TypicalCell, type TypicalProfile } from "./typical";
import {
    effectiveSort,
    headingOf,
    isParkClosed,
    isSortKey,
    matchesQuery,
    normalizeSearch,
    sortRides,
    stoppedSince,
    usualNow,
    usualOpening,
    waitSpark,
    type SortContext,
    type UsualOpening,
} from "./browse";

function ride(id: string, over: Partial<RideVM> = {}): RideVM {
    const status = over.status ?? "OPERATING";
    const isStale = over.isStale ?? false;
    return {
        id, name: id, parkName: "Disneyland Park", parkLabel: "Disneyland", hue: "#fff", status,
        isOpen: status === "OPERATING" && !isStale, waitTime: null, measuredWait: null, lastUpdated: null, isStale, history: [], ...over,
    };
}

// Tuesday 2026-12-29, 7:00 AM Pacific.
const TUE_7AM = new Date("2026-12-29T15:00:00Z");
const at = (minutes: number) => new Date(TUE_7AM.getTime() + minutes * 60000);

function cells(fromHour: number, waits: number[]): (TypicalCell | null)[] {
    const out: (TypicalCell | null)[] = Array(SLOTS_PER_DAY).fill(null);
    waits.forEach((w, i) => { out[fromHour * 2 + i] = { p25: w, p50: w, p75: w, n: 9 }; });
    return out;
}
const profile: TypicalProfile = {
    windowDays: 28,
    days: { weekday: 16, weekend: 12 },
    weekday: cells(8, [6, 20, 30, 40, 62, 40, 30]),
    weekend: cells(9, [25, 30, 40, 50, 60, 70, 20]),
};

const ctx = (over: Partial<SortContext> = {}): SortContext => ({ verdicts: new Map(), headings: new Map(), openings: new Map(), resting: false, ...over });
const ids = (list: RideVM[]) => list.map((r) => r.id).join(" ");

describe("search", () => {
    it("ignores case, punctuation, accents and trademark signs", () => {
        expect(normalizeSearch("Mickey & Minnie's  Runaway")).toBe("mickey and minnies runaway");
        expect(normalizeSearch("Indiana Jones™ Café")).toBe("indiana jones cafe");
    });

    it("matches words in any order, across ride and park names", () => {
        const r = { name: "Star Wars: Rise of the Resistance", parkLabel: "Disneyland" };
        expect(matchesQuery(r, "rise star")).toBe(true);
        expect(matchesQuery(r, "resistance disneyland")).toBe(true);
        expect(matchesQuery(r, "rise mountain")).toBe(false);
        expect(matchesQuery(r, "  ")).toBe(true);
        expect(matchesQuery(r, "™")).toBe(true);
    });

    it("finds hyphenated names typed as one word", () => {
        const r = { name: "WEB SLINGERS: A Spider-Man Adventure", parkLabel: "California Adventure" };
        expect(matchesQuery(r, "spiderman")).toBe(true);
        expect(matchesQuery(r, "spider-man")).toBe(true);
        expect(matchesQuery(r, "webslingers")).toBe(true);
    });
});

describe("sort keys", () => {
    it("accepts only known keys", () => {
        expect(isSortKey("usual")).toBe(true);
        expect(isSortKey("bogus")).toBe(false);
        expect(isSortKey(null)).toBe(false);
    });

    it("falls back from live-only sorts while the park is closed", () => {
        expect(effectiveSort("usual", true)).toBe("short");
        expect(effectiveSort("soon", true)).toBe("short");
        expect(effectiveSort("long", true)).toBe("long");
        expect(effectiveSort("usual", false)).toBe("usual");
    });
});

describe("sortRides", () => {
    const rides = [
        ride("closed", { status: "CLOSED", waitTime: 0 }),
        ride("down", { status: "DOWN", waitTime: 0 }),
        ride("noWait"),
        ride("stale", { waitTime: 5, isStale: true }),
        ride("fifty", { waitTime: 50 }),
        ride("walkOn", { waitTime: 0 }),
        ride("ten", { waitTime: 10 }),
    ];

    it("keeps rides without a live wait last whichever way the waits run", () => {
        expect(ids(sortRides(rides, "short", ctx()))).toBe("walkOn ten fifty noWait down stale closed");
        expect(ids(sortRides(rides, "long", ctx()))).toBe("fifty ten walkOn noWait down stale closed");
    });

    it("orders delayed rides by the wait they still show", () => {
        const late = [ride("b", { waitTime: 60, isStale: true }), ride("a", { waitTime: 70, isStale: true }), ride("c", { waitTime: 5, isStale: true })];
        expect(ids(sortRides(late, "short", ctx()))).toBe("c b a");
    });

    it("orders by distance under usual, with unknown usual after known", () => {
        const verdicts = new Map([["fifty", { delta: -20 }], ["ten", { delta: 5 }]]);
        expect(ids(sortRides(rides, "usual", ctx({ verdicts })))).toMatch(/^fifty ten walkOn /);
    });

    it("puts the fastest-building lines first for 'soon'", () => {
        const headings = new Map([
            ["fifty", { at: "", wait: 45, change: -5 }],
            ["ten", { at: "", wait: 30, change: 20 }],
        ]);
        expect(ids(sortRides(rides, "soon", ctx({ headings })))).toMatch(/^ten fifty walkOn /);
    });

    it("orders a closed park by usual opening waits, ties by the later peak", () => {
        const opening = (wait: number, peak: number): UsualOpening => ({ opensAt: 480, wait, peak: { minuteOfDay: 720, wait: peak }, tomorrow: false });
        const closed = ["a", "b", "c", "d"].map((id) => ride(id, { status: "CLOSED", waitTime: 0 }));
        const openings = new Map([["a", opening(5, 20)], ["b", opening(5, 60)], ["c", opening(30, 90)]]);
        expect(ids(sortRides(closed, "short", ctx({ openings, resting: true })))).toBe("b a c d");
        expect(ids(sortRides(closed, "long", ctx({ openings, resting: true })))).toBe("c b a d");
    });

    it("does not reorder its input", () => {
        const before = ids(rides);
        sortRides(rides, "az", ctx());
        expect(ids(rides)).toBe(before);
    });
});

describe("isParkClosed", () => {
    it("needs a closed ride and nothing running", () => {
        const closed = ride("a", { status: "CLOSED" });
        expect(isParkClosed([closed, ride("b", { status: "DOWN" })], false)).toBe(true);
        expect(isParkClosed([closed, ride("b", { waitTime: 5 })], false)).toBe(false);
        expect(isParkClosed([ride("b", { status: "DOWN" })], false)).toBe(false);
        expect(isParkClosed([], false)).toBe(false);
    });

    it("is not claimed during a feed outage", () => {
        expect(isParkClosed([ride("a", { status: "CLOSED", isStale: true })], true)).toBe(false);
    });
});

describe("usualOpening", () => {
    it("uses today before opening", () => {
        expect(usualOpening(profile, TUE_7AM)).toEqual({ opensAt: 480, wait: 5, peak: { minuteOfDay: 615, wait: 60 }, tomorrow: false });
    });

    it("uses tomorrow after opening, with tomorrow's day type", () => {
        expect(usualOpening(profile, at(16 * 60))).toMatchObject({ opensAt: 480, tomorrow: true });
        // Thursday night → Friday runs on the weekend pattern.
        expect(usualOpening(profile, at((2 * 24 + 16) * 60))).toMatchObject({ opensAt: 540, wait: 25, tomorrow: true });
    });

    it("is null without a profile", () => {
        expect(usualOpening(null, TUE_7AM)).toBeNull();
    });
});

describe("usualNow", () => {
    it("rounds to a posted step and is null outside usual hours", () => {
        expect(usualNow(profile, at(75))).toBe(5);
        expect(usualNow(profile, TUE_7AM)).toBeNull();
    });
});

describe("stoppedSince", () => {
    const h = (min: number, status: string): RideHistoryEntry => ({ waitTime: 0, status, snapshotTime: at(min).toISOString() });

    it("finds the first reading of the current stop, in any input order", () => {
        const history = [h(0, "DOWN"), h(5, "OPERATING"), h(10, "DOWN"), h(15, "DOWN")];
        expect(stoppedSince(history)).toBe(at(10).toISOString());
        expect(stoppedSince([...history].reverse())).toBe(at(10).toISOString());
    });

    it("is null while running, or when the stop began before the history does", () => {
        expect(stoppedSince([h(0, "DOWN"), h(5, "OPERATING")])).toBeNull();
        expect(stoppedSince([h(0, "DOWN"), h(5, "DOWN")])).toBeNull();
        expect(stoppedSince([])).toBeNull();
    });
});

describe("headingOf", () => {
    const p = (horizonMin: number, wait: number) => ({ time: at(horizonMin).toISOString(), horizonMin, wait, lower: wait, upper: wait });

    it("reads the forecast an hour out", () => {
        expect(headingOf([p(30, 20), p(60, 33), p(90, 60)], 20)).toEqual({ at: at(60).toISOString(), wait: 35, change: 13 });
    });

    it("is null when the ride closes sooner or has no wait", () => {
        expect(headingOf([p(30, 20)], 20)).toBeNull();
        expect(headingOf([p(60, 20)], null)).toBeNull();
    });
});

describe("waitSpark", () => {
    const h = (min: number, waitTime: number | null, status = "OPERATING"): RideHistoryEntry => ({ waitTime, status, snapshotTime: at(min).toISOString() });

    it("needs half an hour of operating readings", () => {
        expect(waitSpark([])).toBeNull();
        expect(waitSpark([h(0, 5), h(10, 10)])).toBeNull();
        expect(waitSpark([h(0, 0, "CLOSED"), h(40, 5)])).toBeNull();
    });

    it("covers only the window and reports its ends", () => {
        const spark = waitSpark([h(-600, 90), h(0, 20), h(15, 25), h(30, 30), h(45, 35), h(60, 40)]);
        expect(spark).toMatchObject({ from: 20, to: 40, hours: 1 });
    });

    it("breaks the line across a stop", () => {
        const spark = waitSpark([h(0, 20), h(10, 20), h(20, 0, "DOWN"), h(50, 0, "DOWN"), h(60, 30), h(70, 30)]);
        expect(spark?.path.match(/M/g)).toHaveLength(2);
    });

    it("draws a flat line inside the box", () => {
        const ys = [...(waitSpark([h(0, 0), h(15, 0), h(30, 0)])?.path.matchAll(/ (\d+\.\d)(?= |$)/g) ?? [])].map((m) => Number(m[1]));
        expect(ys.length).toBeGreaterThan(0);
        ys.forEach((y) => { expect(y).toBeGreaterThanOrEqual(3); expect(y).toBeLessThanOrEqual(31); });
    });
});
