import type { RideVM } from "./ride-list";
import type { RideHistoryEntry } from "./types";
import { pacificParts } from "./pacific-time";
import { SLOT_MINUTES, dayTypeOf, roundToPostedStep, typicalAt, typicalDaySummary, type ForecastPoint, type TypicalProfile, type UsualVerdict } from "./typical";
import { isOperating } from "./wait-format";

/** Pure logic behind the browse page: search, ordering, and what to say about a ride that isn't running. */

export type SortKey = "short" | "long" | "usual" | "soon" | "az";

export interface SortOption {
    key: SortKey;
    label: string;
    /** Label while the park is closed and the figures are usual opening waits; null = not offered then. */
    restingLabel: string | null;
    /** Completes "17 attractions, …" for screen readers. */
    announce: string;
}

export const SORT_OPTIONS: SortOption[] = [
    { key: "short", label: "Shortest wait", restingLabel: "Shortest at opening", announce: "shortest wait first" },
    { key: "long", label: "Longest wait", restingLabel: "Longest at opening", announce: "longest wait first" },
    { key: "usual", label: "Best vs. usual", restingLabel: null, announce: "furthest below the usual wait first" },
    { key: "soon", label: "Likely to build", restingLabel: null, announce: "lines most likely to grow first" },
    { key: "az", label: "A to Z", restingLabel: "A to Z", announce: "in alphabetical order" },
];

export function isSortKey(value: unknown): value is SortKey {
    return SORT_OPTIONS.some((o) => o.key === value);
}

/** The order actually used: sorts that need live waits fall back to "short" while the park is closed. */
export function effectiveSort(sort: SortKey, resting: boolean): SortKey {
    const option = SORT_OPTIONS.find((o) => o.key === sort);
    return resting && !option?.restingLabel ? "short" : sort;
}

/** Lower-cases, spells out "&" and drops accents and punctuation: "Mickey & Minnie's" → "mickey and minnies". */
export function normalizeSearch(text: string): string {
    return text
        .normalize("NFD")
        .replace(/[\u0300-\u036f™®]/g, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/['’.]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

/**
 * Every typed word must appear in the ride or park name, in any order.
 * "spiderman" also finds "Spider-Man": the text is matched with and without its spaces.
 */
export function matchesQuery(ride: Pick<RideVM, "name" | "parkLabel">, query: string): boolean {
    const words = normalizeSearch(query).split(" ").filter(Boolean);
    if (words.length === 0) return true;
    const text = normalizeSearch(`${ride.name} ${ride.parkLabel}`);
    const squashed = normalizeSearch(ride.name).replace(/ /g, "");
    return words.every((w) => text.includes(w) || squashed.includes(w));
}

/**
 * The park is shut for the night: nothing is running, and at least one ride
 * says so. A feed outage isn't this — the last statuses are unknown, not closed.
 */
export function isParkClosed(rides: RideVM[], feedDelayed: boolean): boolean {
    return !feedDelayed && !rides.some((r) => isOperating(r.status)) && rides.some((r) => r.status === "CLOSED" && !r.isStale);
}

/** What a ride usually does at its next opening. */
export interface UsualOpening {
    /** Minute of the day it usually starts posting a wait. */
    opensAt: number;
    /** Usual wait in that first half hour, at posted-wait precision. */
    wait: number;
    peak: { minuteOfDay: number; wait: number };
    /** The next opening is tomorrow rather than later today. */
    tomorrow: boolean;
}

export function usualOpening(profile: TypicalProfile | null | undefined, now: Date): UsualOpening | null {
    if (!profile) return null;
    const { weekday, minuteOfDay } = pacificParts(now);
    let day = typicalDaySummary(profile, weekday);
    let type = dayTypeOf(weekday);
    let tomorrow = false;
    if (!day || minuteOfDay >= day.opensAt) {
        const next = (weekday + 1) % 7;
        type = dayTypeOf(next);
        tomorrow = true;
        day = typicalDaySummary(profile, next);
    }
    const first = day && profile[type][Math.floor(day.opensAt / SLOT_MINUTES)];
    if (!day || !first) return null;
    return {
        opensAt: day.opensAt,
        wait: roundToPostedStep(first.p50),
        peak: { minuteOfDay: day.peak.minuteOfDay, wait: roundToPostedStep(day.peak.wait) },
        tomorrow,
    };
}

/** The usual wait right now, at posted-wait precision — context for a ride that is down or closed mid-day. */
export function usualNow(profile: TypicalProfile | null | undefined, now: Date): number | null {
    const cell = typicalAt(profile, now);
    return cell ? roundToPostedStep(cell.p50) : null;
}

/**
 * When the current stop began: the first reading after the ride was last seen
 * running. Null when it is running, or when history doesn't reach back that far.
 */
export function stoppedSince(history: RideHistoryEntry[]): string | null {
    const sorted = [...history].sort((a, b) => Date.parse(b.snapshotTime) - Date.parse(a.snapshotTime));
    let since: string | null = null;
    for (const h of sorted) {
        if (h.status === undefined || isOperating(h.status)) return since;
        since = h.snapshotTime;
    }
    return null;
}

/** Where the line is heading: the forecast about an hour out. */
export interface Heading {
    /** ISO time of the forecast point. */
    at: string;
    /** Expected wait then, at posted-wait precision. */
    wait: number;
    /** Expected change from the posted wait (unrounded, so ties are rare). */
    change: number;
}

const HEADING_HORIZON_MIN = 60;

export function headingOf(points: ForecastPoint[], currentWait: number | null): Heading | null {
    const p = points.find((x) => x.horizonMin === HEADING_HORIZON_MIN);
    if (!p || currentWait === null) return null;
    return { at: p.time, wait: roundToPostedStep(p.wait), change: p.wait - currentWait };
}

export interface SortContext {
    verdicts: ReadonlyMap<string, Pick<UsualVerdict, "delta">>;
    headings: ReadonlyMap<string, Heading>;
    /** Usual opening waits, used in place of live waits while the park is closed. */
    openings: ReadonlyMap<string, UsualOpening>;
    resting: boolean;
}

/** Usable first: a live wait, then running without one, then soonest-likely-back. */
function availability(r: RideVM): number {
    if (r.isOpen) return r.waitTime !== null ? 0 : 1;
    if (r.isStale) return 3;
    if (r.status === "DOWN") return 2;
    if (r.status === "CLOSED") return 4;
    return 5;
}

export function sortRides(rides: RideVM[], sort: SortKey, ctx: SortContext): RideVM[] {
    const byName = (a: RideVM, b: RideVM) => a.name.localeCompare(b.name);
    const order = effectiveSort(sort, ctx.resting);
    if (order === "az") return [...rides].sort(byName);

    const figure = (r: RideVM): number | null => {
        if (ctx.resting) return ctx.openings.get(r.id)?.wait ?? null;
        // A delayed reading still orders the delayed rides among themselves.
        return isOperating(r.status) ? r.waitTime : null;
    };
    // Smaller sorts first; null (nothing to compare) always goes last.
    const key = (r: RideVM): number | null => {
        if (order === "usual") return ctx.verdicts.get(r.id)?.delta ?? null;
        if (order === "soon") {
            const h = ctx.headings.get(r.id);
            return h ? -h.change : null;
        }
        const wait = figure(r);
        return wait !== null && order === "long" ? -wait : wait;
    };
    // Most rides open at 5 minutes; among equals, the one that gets busiest later is worth more first thing.
    const peak = (r: RideVM) => (ctx.resting ? ctx.openings.get(r.id)?.peak.wait ?? 0 : 0);
    const nullsLast = (a: number | null, b: number | null) =>
        a === null || b === null ? Number(a === null) - Number(b === null) : a - b;

    return [...rides].sort((a, b) =>
        (ctx.resting ? 0 : availability(a) - availability(b))
        || nullsLast(key(a), key(b))
        || nullsLast(figure(a), figure(b))
        || peak(b) - peak(a)
        || byName(a, b));
}

export interface WaitSpark {
    /** One sub-path per unbroken stretch of operating readings. */
    path: string;
    from: number;
    to: number;
    /** Hours actually covered, rounded to the half hour. */
    hours: number;
}

export const SPARK_W = 120;
export const SPARK_H = 34;
/** Readings further apart than this are a gap in the line, not a slope. */
const SPARK_GAP_MS = 20 * 60 * 1000;

/**
 * Sparkline of the last few hours, spaced by time. The vertical range never
 * drops below 20 minutes, so a single 5-minute step doesn't look like a cliff.
 * Null when there is under half an hour to draw.
 */
export function waitSpark(history: RideHistoryEntry[], windowMin = 240): WaitSpark | null {
    const pts = history
        .filter((h) => h.waitTime !== null && h.waitTime !== undefined && (h.status === undefined || isOperating(h.status)))
        .map((h) => ({ t: Date.parse(h.snapshotTime), v: h.waitTime as number }))
        .filter((p) => !isNaN(p.t))
        .sort((a, b) => a.t - b.t);
    if (pts.length < 2) return null;
    const end = pts[pts.length - 1].t;
    const shown = pts.filter((p) => p.t >= end - windowMin * 60000);
    const start = shown[0].t;
    if (end - start < 30 * 60000) return null;

    const values = shown.map((p) => p.v);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const range = Math.max(20, hi - lo);
    const base = Math.max(0, (lo + hi) / 2 - range / 2);
    const pad = 3;
    const x = (t: number) => (pad + ((t - start) / (end - start)) * (SPARK_W - 2 * pad)).toFixed(1);
    const y = (v: number) => (SPARK_H - pad - ((v - base) / range) * (SPARK_H - 2 * pad)).toFixed(1);
    let path = "";
    shown.forEach((p, i) => {
        const gap = i === 0 || p.t - shown[i - 1].t > SPARK_GAP_MS;
        path += `${gap ? (i ? " M" : "M") : " L"}${x(p.t)} ${y(p.v)}`;
    });
    return { path, from: shown[0].v, to: values[values.length - 1], hours: Math.max(0.5, Math.round((end - start) / 1800000) / 2) };
}
