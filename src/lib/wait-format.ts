import type { RideHistoryEntry } from "./types";
import { formatDateToChartAxis } from "./utils";
import { parkDayOf } from "./pacific-time";

/**
 * Wait-time presentation helpers shared by the home, grid, and detail screens.
 * Colors are returned as CSS custom-property references so they follow the
 * active night/day theme. Thresholds match the Claude Design source:
 *   <= 20 min  -> light (open)
 *   <= 45 min  -> moderate
 *    > 45 min  -> busy
 */

export function waitColor(v: number | null | undefined): string {
    if (v == null) return "var(--down)";
    if (v <= 20) return "var(--open)";
    if (v <= 45) return "var(--mod)";
    return "var(--busy)";
}

export function isOperating(status?: string | null): boolean {
    return status === "OPERATING";
}

export type StatusKind = "open" | "down" | "closed" | "refurb" | "delayed" | "unknown";

export interface StatusMeta {
    /** Operating with a posted wait we can show. */
    isOpen: boolean;
    kind: StatusKind;
    label: string;
    color: string;
    bg: string;
}

const tint = (color: string) => `color-mix(in srgb, ${color} 16%, transparent)`;

function meta(isOpen: boolean, kind: StatusKind, label: string, color: string): StatusMeta {
    return { isOpen, kind, label, color, bg: tint(color) };
}

/**
 * Status pill metadata used on cards and the detail header. The feed reports
 * OPERATING, DOWN (an unplanned stop — usually back within the hour), CLOSED
 * (outside the ride's hours) and REFURBISHMENT (out for days or weeks); they
 * mean different things to someone deciding where to walk next, so each gets
 * its own label. `stale` marks a reading too old to present as live.
 */
export function statusMeta(
    status: string | undefined | null,
    waitTime: number | null | undefined,
    opts: { stale?: boolean } = {},
): StatusMeta {
    const hasWait = waitTime !== null && waitTime !== undefined;
    if (opts.stale) return meta(false, "delayed", "Data delayed", "var(--mod)");
    switch (status) {
        case "OPERATING":
            return meta(hasWait, "open", "Open", "var(--open)");
        case "DOWN":
            return meta(false, "down", "Temporarily down", "var(--busy)");
        case "REFURBISHMENT":
            return meta(false, "refurb", "Refurbishment", "var(--down)");
        case "CLOSED":
            return meta(false, "closed", "Closed", "var(--down)");
        default:
            return meta(false, "unknown", "Unavailable", "var(--down)");
    }
}

/** Big number shown on a card: the wait, or an em-dash when unavailable. */
export function waitLabel(status: string | undefined | null, waitTime: number | null): string {
    if (!isOperating(status) || waitTime === null || waitTime === undefined) return "—";
    return String(waitTime);
}

export interface MeasuredMeta {
    value: number; // measured P50 in minutes
    label: string; // short comparison phrase
    color: string;
}

/**
 * Crowdsourced "actual" measured wait vs the posted sign. Returns null when
 * there is no measured data for the ride yet. Mirrors the mobile app's helper:
 * within 5 min or 15% reads as "matches posted"; shorter than posted is good
 * news (green), longer is warning (busy).
 */
export function measuredMeta(
    posted: number | null | undefined,
    measured: number | null | undefined,
): MeasuredMeta | null {
    if (measured === null || measured === undefined) return null;
    if (posted === null || posted === undefined) {
        return { value: measured, label: "crowd measured", color: "var(--ink-2)" };
    }
    const diff = measured - posted;
    // A posted 0 has no meaningful percentage — Infinity keeps the %-branch
    // from auto-passing, so a real line behind a walk-on sign reads "longer".
    const absPct = posted > 0 ? Math.abs(diff) / posted : Infinity;
    if (Math.abs(diff) <= 5 || absPct < 0.15) {
        return { value: measured, label: "matches posted", color: "var(--open)" };
    }
    if (diff < 0) {
        return { value: measured, label: `~${Math.abs(diff)}m shorter`, color: "var(--open)" };
    }
    return { value: measured, label: `~${diff}m longer`, color: "var(--busy)" };
}

/**
 * Wait values from history the ride was actually open for, oldest→newest.
 * Excludes null waits and samples where the ride was down/closed (which the feed
 * records as a `0` wait). A genuine `0` while OPERATING — a walk-on — is kept.
 * Legacy history rows with no status are trusted as before.
 */
function numericValues(history: RideHistoryEntry[]): { val: number; time: string }[] {
    return (history ?? [])
        .filter((h) => h.waitTime !== null && h.waitTime !== undefined)
        .filter((h) => h.status === undefined || isOperating(h.status))
        .map((h) => ({ val: h.waitTime as number, time: h.snapshotTime }));
}

/** ±width of the window used to score the "best window", in ms. */
const BEST_WINDOW_HALF_MS = 15 * 60 * 1000;

/**
 * The quietest sustained stretch, not the single lowest reading. Each sample is
 * scored by the mean wait across the ~30-min window centred on it, so a lone
 * glitchy value (e.g. a stray `0` as a ride drops in/out of the feed) can't win
 * on its own — a low reading only becomes the "best window" when its neighbours
 * agree. Windows backed by only one sample are used solely as a last resort when
 * the data is too sparse to corroborate anything.
 */
function bestWindow(
    pts: { val: number; time: string }[],
): { val: number; time: string } | null {
    if (pts.length === 0) return null;
    const times = pts.map((p) => new Date(p.time).getTime());
    let best: { score: number; time: string } | null = null;
    let bestSparse: { score: number; time: string } | null = null;
    for (let i = 0; i < pts.length; i++) {
        let sum = 0;
        let n = 0;
        for (let j = 0; j < pts.length; j++) {
            if (Math.abs(times[j] - times[i]) <= BEST_WINDOW_HALF_MS) {
                sum += pts[j].val;
                n++;
            }
        }
        const score = sum / n;
        const cand = { score, time: pts[i].time };
        if (n >= 2 && (best === null || score < best.score)) best = cand;
        if (bestSparse === null || pts[i].val < bestSparse.score) {
            bestSparse = { score: pts[i].val, time: pts[i].time };
        }
    }
    const chosen = best ?? bestSparse!;
    return { val: Math.round(chosen.score), time: chosen.time };
}

const pacificDayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

/** "YYYY-MM-DD" of `d` in Pacific time; built from parts so locale order can't matter. */
function pacificDayKey(d: Date): string {
    const parts = pacificDayFormatter.formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * The samples from the current Disneyland (Pacific) calendar day, oldest→newest.
 * The "today" stat cards are computed from this rather than from the chart's
 * range filter, so "Peak today" means today and a short range (e.g. last 30 min
 * with a single sample) can't blank the whole detail view.
 */
export function pacificDayHistory(history: RideHistoryEntry[], now: Date = new Date()): RideHistoryEntry[] {
    const today = pacificDayKey(now);
    return (history ?? [])
        .filter((h) => {
            const t = new Date(h.snapshotTime);
            return !isNaN(t.getTime()) && pacificDayKey(t) === today;
        })
        .sort((a, b) => new Date(a.snapshotTime).getTime() - new Date(b.snapshotTime).getTime());
}

/**
 * The samples from the current park day, oldest→newest. Unlike the calendar-day
 * `pacificDayHistory`, the park day runs 4 AM → 4 AM, so readings from just
 * after midnight count toward the night they belong to — "Peak today … around
 * 12:05 AM" on the following morning is last night's line, not today's.
 */
export function parkDayHistory(history: RideHistoryEntry[], now: Date = new Date()): RideHistoryEntry[] {
    const { start } = parkDayOf(now);
    const end = start + 24 * 60 * 60 * 1000;
    return (history ?? [])
        .filter((h) => {
            const t = new Date(h.snapshotTime).getTime();
            return !isNaN(t) && t >= start && t < end;
        })
        .sort((a, b) => new Date(a.snapshotTime).getTime() - new Date(b.snapshotTime).getTime());
}

export interface RideStats {
    hasData: boolean;
    current: number;
    avg: number;
    peak: number;
    peakTime: string;
    best: number;
    bestTime: string;
}

/** Stat-card figures (current / today's average / peak / best window) from history. */
export function rideStats(history: RideHistoryEntry[]): RideStats {
    const pts = numericValues(history);
    if (pts.length < 1) {
        return { hasData: false, current: 0, avg: 0, peak: 0, peakTime: "", best: 0, bestTime: "" };
    }
    const vals = pts.map((p) => p.val);
    const current = vals[vals.length - 1];
    const avg = Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
    let peak = pts[0];
    for (const p of pts) {
        if (p.val > peak.val) peak = p;
    }
    const best = bestWindow(pts)!;
    return {
        hasData: pts.length > 1,
        current,
        avg,
        peak: peak.val,
        peakTime: formatDateToChartAxis(new Date(peak.time)),
        best: best.val,
        bestTime: formatDateToChartAxis(new Date(best.time)),
    };
}

export interface TrendInfo {
    dir: "up" | "down" | "flat";
    /** Change in minutes over the last half hour (negative = shorter). */
    delta: number;
    pct: number;
    label: string;
    color: string;
    /** Rotation (deg) for the arrow glyph: 0 up, 180 down, 90 flat. */
    rot: number;
}

/**
 * How the line is moving: compares the latest wait to roughly 30 minutes earlier.
 * Reported in minutes — posted waits move in 5-minute steps, so a percentage
 * turns 5 → 10 into "100% busier". Anything under one step counts as steady.
 */
export function trendInfo(history: RideHistoryEntry[]): TrendInfo | null {
    const pts = numericValues(history);
    if (pts.length < 2) return null;
    const last = pts[pts.length - 1];
    const lastT = new Date(last.time).getTime();
    
    // Find the entry closest to 30 minutes before the latest snapshot.
    const target = lastT - 30 * 60 * 1000;
    let back = pts[0];
    let minDiff = Math.abs(new Date(back.time).getTime() - target);
    for (const p of pts) {
        const diff = Math.abs(new Date(p.time).getTime() - target);
        if (diff < minDiff) {
            minDiff = diff;
            back = p;
        }
    }
    
    // Ensure the closest point is within the [15, 45] minutes window
    const backT = new Date(back.time).getTime();
    if (Math.abs(backT - target) > 15 * 60 * 1000) {
        return { dir: "flat", delta: 0, pct: 0, label: "Holding steady", color: "var(--ink-3)", rot: 90 };
    }

    const delta = Math.round(last.val - back.val);
    const pct = back.val > 0 ? Math.round((delta / back.val) * 100) : 0;
    if (delta >= 5) return { dir: "up", delta, pct, label: `Up ${delta} min`, color: "var(--busy)", rot: 0 };
    if (delta <= -5) return { dir: "down", delta, pct, label: `Down ${Math.abs(delta)} min`, color: "var(--open)", rot: 180 };
    return { dir: "flat", delta, pct, label: "Holding steady", color: "var(--ink-3)", rot: 90 };
}

/**
 * Builds a normalised sparkline path in a 120×34 viewBox from the most recent
 * history points of operating status. Returns "" when there isn't enough data.
 */
export function sparkPath(history: RideHistoryEntry[]): string {
    const ptsAll = numericValues(history);
    if (ptsAll.length < 2) return "";
    const last = ptsAll[ptsAll.length - 1];
    const cutoff = new Date(last.time).getTime() - 30 * 60 * 1000;
    const recent = ptsAll.filter((p) => new Date(p.time).getTime() >= cutoff);
    if (recent.length < 2) return "";
    const pts = recent.map((p) => p.val);
    const W = 120, H = 34, p = 3, n = pts.length;
    const max = Math.max(10, ...pts);
    const min = Math.min(...pts);
    let yMin = 0;
    if (max > min) {
        const minVal = min > 0 ? min - Math.max(5, (max - min) * 0.1) : 0;
        yMin = Math.max(0, minVal);
    }
    const range = max - yMin || 1;
    const x = (i: number) => p + (i / (n - 1)) * (W - 2 * p);
    const y = (v: number) => H - p - ((v - yMin) / range) * (H - 2 * p);
    let d = `M${x(0).toFixed(1)} ${y(pts[0]).toFixed(1)}`;
    for (let i = 1; i < n; i++) d += ` L${x(i).toFixed(1)} ${y(pts[i]).toFixed(1)}`;
    return d;
}
