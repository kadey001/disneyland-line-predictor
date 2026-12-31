import type { RideVM } from "./ride-list";
import { pacificParts } from "./pacific-time";
import {
    rideOutlook,
    roundToPostedStep,
    typicalAt,
    typicalCurve,
    typicalDaySummary,
    usualVerdict,
    type RideAdvice,
    type TypicalProfiles,
    type UsualVerdict,
} from "./typical";

/**
 * The home page's two answers, as pure functions: "what should I ride now?"
 * while the park is open, and "where should I start?" while it is closed.
 */

/**
 * Treats a 0-minute wait as "none posted". The source feed sends null for a
 * ride that is open but has no number on its sign (common for the first
 * minutes of the day), and the collector stores that as 0, so a 0 can't be told
 * from a walk-on. Suggesting a headliner on the strength of one would send
 * people to a real line. Walk-ons are normally posted as 5.
 */
export function withPostedWaits(rides: RideVM[]): RideVM[] {
    return rides.map((r) => ({
        ...r,
        waitTime: r.waitTime === 0 ? null : r.waitTime,
        history: r.history.filter((h) => h.waitTime !== 0),
    }));
}

/** A ride with a live wait, plus what we can say about it right now. */
export interface RideInsight {
    ride: RideVM;
    wait: number;
    verdict: UsualVerdict | null;
    advice: RideAdvice | null;
}

/** Live rides with their usual-wait verdict and outlook. Both are null until `now` and the profile are known. */
export function rideInsights(rides: RideVM[], profiles: TypicalProfiles, now: Date | null): RideInsight[] {
    const out: RideInsight[] = [];
    for (const ride of rides) {
        if (!ride.isOpen || ride.waitTime === null) continue;
        const profile = profiles[ride.id];
        out.push({
            ride,
            wait: ride.waitTime,
            verdict: now ? usualVerdict(ride.waitTime, typicalAt(profile, now)) : null,
            advice: now ? rideOutlook(profile, now, ride.waitTime, ride.history) : null,
        });
    }
    return out;
}

/** What a minute in line costs, against a minute saved. Keeps a long line from winning on a modest saving. */
const WAIT_COST = 0.35;

export interface TopPick extends RideInsight {
    /** Running clearly under its usual wait for this hour. */
    under: boolean;
    /** The forecast says the line is about to climb. */
    climbing: boolean;
}

/**
 * The one ride to suggest right now. A ride earns its place by the minutes it
 * saves (against its usual wait, or against the climb the forecast expects;
 * the larger of the two, since they usually describe the same gap), less a
 * share of the line itself. Rides the forecast says to leave for later are
 * only used when nothing else is running. With no usual data at all this is
 * simply the shortest posted wait.
 */
export function topPick(insights: RideInsight[]): TopPick | null {
    const ready = insights.filter((i) => i.advice?.kind !== "wait");
    const pool = ready.length > 0 ? ready : insights;
    let best: TopPick | null = null;
    let bestScore = -Infinity;
    for (const i of pool) {
        const under = i.verdict?.kind === "quieter";
        const climbing = i.advice?.kind === "go" && i.advice.wait !== undefined && !!i.advice.at;
        const saved = Math.max(under ? -i.verdict!.delta : 0, climbing ? i.advice!.wait! - i.wait : 0);
        const score = saved - i.wait * WAIT_COST;
        if (score > bestScore || (score === bestScore && best && i.wait < best.wait)) {
            best = { ...i, under, climbing };
            bestScore = score;
        }
    }
    return best;
}

/** Rides running well under their usual wait, biggest gap first. */
export function underUsual(insights: RideInsight[], n = 4): (RideInsight & { verdict: UsualVerdict })[] {
    return insights
        .filter((i): i is RideInsight & { verdict: UsualVerdict } => i.verdict?.kind === "quieter")
        .sort((a, b) => a.verdict.delta - b.verdict.delta)
        .slice(0, n);
}

export type TimedInsight = RideInsight & { advice: RideAdvice & { at: string; wait: number } };

/** Rides where the forecast says timing matters, biggest swing first. */
export function worthTiming(insights: RideInsight[], n = 4): TimedInsight[] {
    return insights
        .filter((i): i is TimedInsight => !!i.advice && i.advice.kind !== "steady" && !!i.advice.at && i.advice.wait !== undefined)
        .sort((a, b) => Math.abs(b.advice.wait - b.wait) - Math.abs(a.advice.wait - a.wait))
        .slice(0, n);
}

export interface PlanStop {
    ride: RideVM;
    /** Minute of the day to ride, and the usual wait then (posted-wait precision). */
    at: number;
    wait: number;
    /** The usual peak this avoids. */
    peakAt: number;
    peakWait: number;
}

export interface DayPlan {
    /** Weekday the plan is for (0 = Sunday), and whether that is today in park time. */
    weekday: number;
    isToday: boolean;
    /** Minute of the day when most rides usually start posting waits. */
    opensAt: number;
    /** Short at opening, long later. */
    early: PlanStop[];
    /** Long most of the day, short again in the evening. */
    late: PlanStop[];
}

/** A stop is only worth planning around if it saves at least this much. */
const MIN_PLAN_SAVING = 10;
/** "Evening" for the plan: the last three hours a ride usually posts waits. */
const EVENING_MIN = 3 * 60;

function mostCommon(values: number[]): number {
    const counts = new Map<number, number>();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    let best = values[0];
    for (const [v, c] of counts) {
        const top = counts.get(best)!;
        if (c > top || (c === top && v < best)) best = v;
    }
    return best;
}

function opensOn(rides: RideVM[], profiles: TypicalProfiles, weekday: number): number | null {
    const opens = rides.flatMap((r) => typicalDaySummary(profiles[r.id], weekday)?.opensAt ?? []);
    return opens.length > 0 ? mostCommon(opens) : null;
}

/**
 * A plan for the next park day from the usual curves: rides to do first
 * because their lines build, and rides to leave for the evening because they
 * drain. Null until usual data is available. Rides out for refurbishment are
 * left out; a ride appears in one list only.
 */
export function planDay(rides: RideVM[], profiles: TypicalProfiles, now: Date, n = 4): DayPlan | null {
    const { weekday: today, minuteOfDay } = pacificParts(now);
    const todayOpens = opensOn(rides, profiles, today);
    const isToday = todayOpens !== null && minuteOfDay < todayOpens + 60;
    const weekday = isToday ? today : (today + 1) % 7;
    const opensAt = isToday ? todayOpens : opensOn(rides, profiles, weekday);
    if (opensAt === null) return null;

    const early: PlanStop[] = [];
    const late: PlanStop[] = [];
    for (const ride of rides) {
        if (ride.status === "REFURBISHMENT") continue;
        const summary = typicalDaySummary(profiles[ride.id], weekday);
        if (!summary) continue;
        const curve = typicalCurve(profiles[ride.id], weekday).filter((p) => p.minuteOfDay >= 5 * 60);
        const peakAt = summary.peak.minuteOfDay;
        const peakWait = roundToPostedStep(summary.peak.wait);

        const openWait = roundToPostedStep((curve[0].p50 + curve[1].p50) / 2);
        const first: PlanStop = { ride, at: summary.opensAt, wait: openWait, peakAt, peakWait };

        // The last slot is left out: lines collapse as a ride closes, too late to plan for.
        const evening = curve.slice(0, -1).filter((p) => p.minuteOfDay >= summary.closesAt - EVENING_MIN && p.minuteOfDay > peakAt);
        const low = evening.reduce<(typeof evening)[number] | null>((m, p) => (!m || p.p50 < m.p50 ? p : m), null);
        const last: PlanStop | null = low && { ride, at: Math.floor(low.minuteOfDay / 30) * 30, wait: roundToPostedStep(low.p50), peakAt, peakWait };

        const earlySaving = peakWait - first.wait;
        const lateSaving = last ? peakWait - last.wait : 0;
        if (earlySaving >= MIN_PLAN_SAVING && earlySaving >= lateSaving) early.push(first);
        else if (last && lateSaving >= MIN_PLAN_SAVING) late.push(last);
    }
    const bySaving = (a: PlanStop, b: PlanStop) => b.peakWait - b.wait - (a.peakWait - a.wait) || a.wait - b.wait;
    return { weekday, isToday, opensAt, early: early.sort(bySaving).slice(0, n), late: late.sort(bySaving).slice(0, n) };
}
