import { describe, expect, it } from "vitest";
import { planDay, rideInsights, topPick, underUsual, withPostedWaits, worthTiming, type RideInsight } from "./home-picks";
import type { RideVM } from "./ride-list";
import { SLOTS_PER_DAY, type TypicalCell, type TypicalProfile } from "./typical";

const ride = (id: string, waitTime: number | null, over: Partial<RideVM> = {}): RideVM => ({
    id, name: id, parkName: "P", parkLabel: "P", hue: "", status: "OPERATING", isOpen: true, waitTime,
    measuredWait: null, lastUpdated: null, isStale: false, history: [], ...over,
});

/** Same curve every day: `wait(hour)` from 8:00 to 22:00, null outside. */
const profile = (wait: (hour: number) => number, opens = 8, closes = 22): TypicalProfile => {
    const cells: (TypicalCell | null)[] = Array.from({ length: SLOTS_PER_DAY }, (_, i) => {
        const h = i / 2;
        if (h < opens || h >= closes) return null;
        const p50 = wait(h);
        return { p25: p50 - 3, p50, p75: p50 + 3, n: 10 };
    });
    return { windowDays: 28, days: { weekday: 16, weekend: 12 }, weekday: cells, weekend: cells };
};

const insight = (id: string, wait: number, over: Partial<RideInsight> = {}): RideInsight => ({
    ride: ride(id, wait), wait, verdict: null, advice: null, ...over,
});
const quieter = (usual: number, wait: number): RideInsight["verdict"] => ({ kind: "quieter", usual, delta: wait - usual, label: "", short: "", color: "" });
const advice = (kind: "go" | "wait", wait: number): RideInsight["advice"] => ({ kind, title: "", detail: "", at: "2026-06-02T20:00:00Z", wait });

// Tuesday 2 June 2026, Pacific daylight time (UTC-7).
const at = (hour: number) => new Date(Date.UTC(2026, 5, 2, hour + 7));

describe("withPostedWaits", () => {
    it("treats an open ride at 0 as having no posted wait, so it is never picked", () => {
        const history = [0, 20].map((waitTime) => ({ waitTime, snapshotTime: "2026-06-02T19:00:00Z", status: "OPERATING" }) as RideVM["history"][number]);
        const [headliner, short] = withPostedWaits([ride("headliner", 0, { history }), ride("short", 5)]);
        expect(headliner).toMatchObject({ waitTime: null, isOpen: true });
        expect(headliner.history.map((h) => h.waitTime)).toEqual([20]);
        expect(topPick(rideInsights([headliner, short], {}, null))!.ride.id).toBe("short");
    });
});

describe("rideInsights", () => {
    it("keeps only rides with a live wait, and says nothing about usual before the time is known", () => {
        const rides = [ride("a", 10), ride("shut", 0, { isOpen: false }), ride("unposted", null)];
        const out = rideInsights(rides, { a: profile(() => 40) }, null);
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ wait: 10, verdict: null, advice: null });
    });

    it("adds the verdict once the time is known", () => {
        const [a] = rideInsights([ride("a", 10)], { a: profile(() => 40) }, at(12));
        expect(a.verdict).toMatchObject({ kind: "quieter", usual: 40 });
    });
});

describe("topPick", () => {
    it("is the shortest wait when nothing is known about usual", () => {
        expect(topPick([insight("a", 30), insight("b", 5), insight("c", 15)])).toMatchObject({ wait: 5, under: false, climbing: false });
    });

    it("prefers a real saving over a walk-on that is always a walk-on", () => {
        const pick = topPick([insight("walk-on", 5), insight("bargain", 20, { verdict: quieter(45, 20) })]);
        expect(pick).toMatchObject({ ride: { id: "bargain" }, under: true });
    });

    it("does not send anyone to a very long line for a modest saving", () => {
        expect(topPick([insight("walk-on", 5), insight("long", 75, { verdict: quieter(95, 75) })])!.ride.id).toBe("walk-on");
    });

    it("counts a coming climb as a saving", () => {
        const pick = topPick([insight("flat", 5), insight("climber", 20, { advice: advice("go", 50) })]);
        expect(pick).toMatchObject({ ride: { id: "climber" }, climbing: true });
    });

    it("skips rides that get better later, unless they are all there is", () => {
        const later = insight("later", 5, { advice: advice("wait", 0) });
        expect(topPick([later, insight("now", 25)])!.ride.id).toBe("now");
        expect(topPick([later])!.ride.id).toBe("later");
        expect(topPick([])).toBeNull();
    });
});

describe("underUsual and worthTiming", () => {
    it("order by the size of the gap and drop rides with nothing to say", () => {
        const list = [
            insight("small", 30, { verdict: quieter(40, 30), advice: advice("go", 45) }),
            insight("big", 20, { verdict: quieter(50, 20), advice: advice("wait", 0) }),
            insight("none", 10),
        ];
        expect(underUsual(list).map((i) => i.ride.id)).toEqual(["big", "small"]);
        expect(worthTiming(list).map((i) => i.ride.id)).toEqual(["big", "small"]);
        expect(underUsual(list, 1)).toHaveLength(1);
    });
});

describe("planDay", () => {
    const profiles = {
        builds: profile((h) => (h < 10 ? 15 : 60)),
        drains: profile((h) => (h < 18 ? 60 : 20)),
        flat: profile(() => 10),
    };
    const rides = ["builds", "drains", "flat"].map((id) => ride(id, null, { status: "CLOSED", isOpen: false }));

    it("splits rides into an early list and an evening list", () => {
        const plan = planDay(rides, profiles, at(6))!;
        expect(plan).toMatchObject({ weekday: 2, isToday: true, opensAt: 8 * 60 });
        expect(plan.early.map((s) => [s.ride.id, s.at, s.wait, s.peakWait])).toEqual([["builds", 480, 15, 60]]);
        expect(plan.late.map((s) => [s.ride.id, s.wait, s.peakWait])).toEqual([["drains", 20, 60]]);
        expect(plan.late[0].at).toBeGreaterThanOrEqual(19 * 60);
    });

    it("plans tomorrow once today's opening has passed", () => {
        expect(planDay(rides, profiles, at(23))).toMatchObject({ weekday: 3, isToday: false });
        // 1 AM belongs to the calendar day that opens in a few hours.
        expect(planDay(rides, profiles, new Date(Date.UTC(2026, 5, 3, 8)))).toMatchObject({ weekday: 3, isToday: true });
    });

    it("leaves out refurbished rides and is null without usual data", () => {
        const shut = rides.map((r) => ({ ...r, status: "REFURBISHMENT" }));
        expect(planDay(shut, profiles, at(6))!.early).toEqual([]);
        expect(planDay(rides, {}, at(6))).toBeNull();
    });

    it("uses the opening time most rides share", () => {
        const mixed = { a: profile(() => 10, 7), b: profile(() => 10, 9), c: profile(() => 10, 9) };
        expect(planDay(["a", "b", "c"].map((id) => ride(id, null)), mixed, at(5))!.opensAt).toBe(9 * 60);
    });
});
