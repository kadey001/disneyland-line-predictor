import type { RideHistoryEntry } from "./types";
import type { RideVM } from "./ride-list";
import { formatMinuteOfDay, formatParkTime, parkDayOf } from "./pacific-time";
import {
    dayTypeOf,
    roundToPostedStep,
    typicalAtMinute,
    typicalDaySummary,
    type ForecastPoint,
    type TypicalCell,
    type TypicalProfile,
} from "./typical";

/**
 * Pure logic behind the ride detail page: everything it says in words and every
 * series its charts draw. Estimates are reported in 5-minute steps, the
 * precision of the posted waits they are built from.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Two readings further apart than this aren't joined into one line. */
export const MAX_GAP_MS = 20 * MIN;

const wasOperating = (h: RideHistoryEntry) => h.waitTime !== null && (h.status === undefined || h.status === "OPERATING");

/** "40–55 min", or "about 40 min" when both ends round to the same step. */
export function formatWaitRange(lower: number, upper: number): string {
    const lo = roundToPostedStep(lower);
    const hi = roundToPostedStep(upper);
    return lo === hi ? `about ${lo} min` : `${lo}–${hi} min`;
}

export interface HourAhead {
    /** Epoch ms of a whole clock hour. */
    t: number;
    wait: number;
    lower: number;
    upper: number;
}

interface Anchor {
    t: number;
    wait: number;
    lower: number;
    upper: number;
}

function forecastAnchors(forecast: ForecastPoint[], currentWait: number | null, nowMs: number): Anchor[] {
    if (currentWait === null || forecast.length === 0) return [];
    return [
        { t: nowMs, wait: currentWait, lower: currentWait, upper: currentWait },
        ...forecast.map((p) => ({ t: Date.parse(p.time), wait: p.wait, lower: p.lower, upper: p.upper })),
    ].filter((a) => !isNaN(a.t));
}

/** The forecast at any moment inside its window (linear between points), or null outside it. */
export function forecastAt(anchors: Anchor[], t: number): Anchor | null {
    if (anchors.length < 2 || t < anchors[0].t || t > anchors[anchors.length - 1].t) return null;
    const i = Math.max(1, anchors.findIndex((a) => a.t >= t));
    const a = anchors[i - 1];
    const b = anchors[i];
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    const mix = (x: number, y: number) => x + (y - x) * f;
    return { t, wait: mix(a.wait, b.wait), lower: mix(a.lower, b.lower), upper: mix(a.upper, b.upper) };
}

/** The forecast read off at the next few whole hours, skipping any too close to now to be news. */
export function hoursAhead(forecast: ForecastPoint[], currentWait: number | null, now: Date, count = 4): HourAhead[] {
    const nowMs = now.getTime();
    const anchors = forecastAnchors(forecast, currentWait, nowMs);
    const out: HourAhead[] = [];
    for (let t = Math.ceil((nowMs + 20 * MIN) / HOUR) * HOUR; out.length < count; t += HOUR) {
        const p = forecastAt(anchors, t);
        if (!p) break;
        out.push({ t, wait: roundToPostedStep(p.wait), lower: roundToPostedStep(p.lower), upper: roundToPostedStep(p.upper) });
    }
    return out;
}

export interface OpeningInfo {
    /** Where now sits against the ride's usual hours today. */
    phase: "before" | "during" | "after";
    /** Minute of day it usually starts posting waits: today, or the next day when `phase` is "after". */
    opensAt: number;
    /** Minute of (park) day of its last usual posted wait today. */
    closesAt: number;
    /** The same moment as epoch ms. */
    closesAtMs: number;
    /** Usual range over the first hour after opening. */
    firstHour: { lower: number; upper: number } | null;
}

/** When this ride usually opens next, from the hours it has posted waits in recent weeks. */
export function openingInfo(profile: TypicalProfile | null, now: Date): OpeningInfo | null {
    const day = parkDayOf(now);
    const today = typicalDaySummary(profile, day.weekday);
    if (!profile || !today) return null;
    const minute = (now.getTime() - day.midnight) / MIN;
    const phase = minute < today.opensAt ? "before" : minute < today.closesAt ? "during" : "after";
    const weekday = phase === "after" ? (day.weekday + 1) % 7 : day.weekday;
    const next = phase === "after" ? typicalDaySummary(profile, weekday) : today;
    if (!next) return null;
    return { phase, opensAt: next.opensAt, closesAt: today.closesAt, closesAtMs: day.midnight + today.closesAt * MIN, firstHour: firstHourRange(profile[dayTypeOf(weekday)], next.opensAt) };
}

export function firstHourRange(cells: (TypicalCell | null)[], opensAt: number): { lower: number; upper: number } | null {
    const first = [opensAt + 15, opensAt + 45].map((m) => typicalAtMinute(cells, m)).filter((c): c is TypicalCell => !!c);
    if (first.length === 0) return null;
    return {
        lower: first.reduce((s, c) => s + c.p25, 0) / first.length,
        upper: first.reduce((s, c) => s + c.p75, 0) / first.length,
    };
}

/** Minutes between the first and last wait posted while running; 0 with fewer than two. */
export function postedSpanMin(history: RideHistoryEntry[]): number {
    const times = history.filter(wasOperating).map((h) => Date.parse(h.snapshotTime));
    return times.length < 2 ? 0 : (times[times.length - 1] - times[0]) / MIN;
}

/** Too little of the day behind us for "how today is running" to mean anything. */
const MIN_TODAY_READINGS = 4;
const MIN_TODAY_SPAN_MS = HOUR;

/**
 * How today has run against usual, in minutes (5-minute steps): the average gap
 * between each posted wait and the usual for its own time of day. Unlike a plain
 * average this doesn't just track how much of the morning is included. Null
 * until there is at least an hour of readings to compare.
 */
export function todayVersusUsual(today: RideHistoryEntry[], cells: (TypicalCell | null)[], midnight: number): number | null {
    const gaps: { t: number; gap: number }[] = [];
    for (const h of today) {
        if (!wasOperating(h)) continue;
        const t = Date.parse(h.snapshotTime);
        const minute = (t - midnight) / MIN;
        const cell = minute >= 0 && minute < 1440 ? typicalAtMinute(cells, minute) : null;
        if (cell) gaps.push({ t, gap: (h.waitTime as number) - cell.p50 });
    }
    if (gaps.length < MIN_TODAY_READINGS || gaps[gaps.length - 1].t - gaps[0].t < MIN_TODAY_SPAN_MS) return null;
    const mean = gaps.reduce((s, g) => s + g.gap, 0) / gaps.length;
    return Math.round(mean / 5) * 5 || 0;
}

/**
 * Other rides in the same park worth walking to instead: running now, and — when
 * this ride has a wait of its own — at least 10 minutes shorter. Shortest first.
 */
export function shorterNearby(rides: RideVM[], ride: RideVM, count = 3): RideVM[] {
    const limit = ride.isOpen && ride.waitTime !== null ? ride.waitTime - 10 : Infinity;
    return rides
        .filter((r) => r.id !== ride.id && r.parkName === ride.parkName && r.isOpen && r.waitTime !== null && r.waitTime <= limit)
        .sort((a, b) => (a.waitTime as number) - (b.waitTime as number) || a.name.localeCompare(b.name))
        .slice(0, count);
}

// ---------------------------------------------------------------------------
// Chart series
// ---------------------------------------------------------------------------

export interface Reading {
    t: number;
    wait: number;
}

export interface Span {
    from: number;
    to: number;
}

export interface PostedSeries {
    /** Unbroken runs of posted waits; a closure or a hole in the data starts a new one. */
    runs: Reading[][];
    /** Stretches when the ride was reported down. */
    downs: Span[];
}

/** Splits raw samples (oldest first) into drawable runs and downtime, up to `until`. */
export function postedSeries(history: RideHistoryEntry[], until: number): PostedSeries {
    const runs: Reading[][] = [];
    const downs: Span[] = [];
    let run: Reading[] | null = null;
    let down: Span | null = null;
    let prevT = -Infinity;
    for (const h of history) {
        const t = Date.parse(h.snapshotTime);
        if (isNaN(t) || t > until) continue;
        if (t - prevT > MAX_GAP_MS) {
            run = null;
            down = null;
        }
        prevT = t;
        if (wasOperating(h)) {
            if (down) down.to = t;
            down = null;
            if (!run) runs.push((run = []));
            run.push({ t, wait: h.waitTime as number });
        } else {
            run = null;
            if (h.status === "DOWN") {
                if (down) down.to = t;
                else downs.push((down = { from: t, to: t }));
            } else {
                down = null;
            }
        }
    }
    // Still down at the last word: carry it up to the present.
    if (down && until - down.to <= MAX_GAP_MS) down.to = until;
    return { runs, downs };
}

/**
 * How long run `i`'s last reading stood: until the next sample said otherwise
 * (the ride went down) or, for the newest run of a ride still running, until now.
 */
export function runEnd(series: PostedSeries, i: number, now: number | null): number {
    const run = series.runs[i];
    const last = run[run.length - 1].t;
    const stop = series.downs.find((d) => d.from > last && d.from - last <= MAX_GAP_MS);
    if (stop) return stop.from;
    return i === series.runs.length - 1 && now !== null && now - last <= MAX_GAP_MS ? now : last;
}

/** The posted wait showing at `t`: the last reading at or before it, if recent enough. */
export function postedAt(series: PostedSeries, t: number): number | null {
    if (isDownAt(series, t)) return null;
    let last: Reading | null = null;
    for (const run of series.runs) for (const r of run) if (r.t <= t) last = r;
    return last && t - last.t <= MAX_GAP_MS ? last.wait : null;
}

/** Whether the ride was reported down at `t`; the moment it reopens counts as running. */
export function isDownAt(series: PostedSeries, t: number): boolean {
    return series.downs.some((d) => t >= d.from && (t < d.to || d.from === d.to));
}

/** Round, evenly spaced Y ticks that clear the tallest thing drawn. */
export function waitScale(peak: number): { max: number; ticks: number[] } {
    const step = peak <= 40 ? 10 : peak <= 90 ? 20 : peak <= 150 ? 30 : 60;
    const max = Math.max(step * 2, Math.ceil((peak + 1) / step) * step);
    return { max, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
}

const TICK_STEPS_MIN = [10, 15, 30, 60, 120, 180, 240, 360];

/** Clock-aligned X ticks, spanning at most `maxCount` steps. `origin` is a park midnight. */
export function timeTicks(start: number, end: number, origin: number, maxCount: number): number[] {
    const step = (TICK_STEPS_MIN.find((s) => (end - start) / (s * MIN) <= Math.max(1, maxCount)) ?? 360) * MIN;
    const ticks: number[] = [];
    for (let t = origin + Math.ceil((start - origin) / step) * step; t <= end; t += step) ticks.push(t);
    return ticks;
}

export interface UsualPoint {
    t: number;
    p25: number;
    p50: number;
    p75: number;
}

export interface OutlookModel {
    start: number;
    end: number;
    posted: PostedSeries;
    /** Usual curve as unbroken runs. */
    usual: UsualPoint[][];
    /** Forecast from now, starting at the live wait; empty when there is none. */
    forecast: Anchor[];
    peak: number;
}

export interface OutlookInput {
    today: RideHistoryEntry[];
    cells: (TypicalCell | null)[];
    forecast: ForecastPoint[];
    currentWait: number | null;
    now: Date;
    /** Epoch ms of the Pacific midnight that began the park day's date. */
    midnight: number;
}

/** Everything the day chart draws, or null when there isn't an hour's worth of anything. */
export function outlookModel({ today, cells, forecast, currentWait, now, midnight }: OutlookInput): OutlookModel | null {
    const nowMs = now.getTime();
    const posted = postedSeries(today, nowMs);

    // From 4 AM: the small hours belong to last night's close.
    const usual: UsualPoint[][] = [];
    let run: UsualPoint[] | null = null;
    for (let m = 4 * 60; m <= 1440; m += 15) {
        const cell = typicalAtMinute(cells, m);
        // Where the cells stop, carry the last one to the edge of its slot.
        const c = cell ?? (run ? typicalAtMinute(cells, m - 1) : null);
        if (!c) continue;
        if (!run) usual.push((run = []));
        run.push({ t: midnight + m * MIN, p25: c.p25, p50: c.p50, p75: c.p75 });
        if (!cell) run = null;
    }

    const anchors = forecastAnchors(forecast, currentWait, nowMs);
    const times = [
        ...posted.runs.flatMap((r) => [r[0].t, r[r.length - 1].t]),
        ...usual.flatMap((r) => [r[0].t, r[r.length - 1].t]),
        ...anchors.map((a) => a.t),
        ...(currentWait !== null ? [nowMs] : []),
    ];
    if (times.length === 0) return null;
    const start = Math.min(...times);
    const end = Math.max(...times);
    if (end - start < HOUR) return null;

    const peak = Math.max(
        ...posted.runs.flat().map((r) => r.wait),
        ...usual.flat().map((u) => u.p75),
        ...anchors.map((a) => a.upper),
        0,
    );
    return { start, end, posted, usual, forecast: anchors, peak };
}

export interface HourRow {
    t: number;
    posted: number | null;
    down: boolean;
    usual: string | null;
    forecast: string | null;
    forecastRange: string | null;
}

/** The day chart as hourly rows, for the table view. */
export function outlookRows(model: OutlookModel, cells: (TypicalCell | null)[], midnight: number, now: Date): HourRow[] {
    const nowMs = now.getTime();
    const rows: HourRow[] = [];
    for (let t = midnight + Math.ceil((model.start - midnight) / HOUR) * HOUR; t <= model.end; t += HOUR) {
        rows.push({ t, ...readOutlook(model, cells, midnight, nowMs, t) });
    }
    return rows;
}

/** What the day chart shows at one moment: shared by its tooltip and its table. */
export function readOutlook(model: OutlookModel, cells: (TypicalCell | null)[], midnight: number, nowMs: number, t: number): Omit<HourRow, "t"> {
    const minute = (t - midnight) / MIN;
    const cell = minute >= 0 && minute < 1440 ? typicalAtMinute(cells, minute) : null;
    const ahead = t > nowMs ? forecastAt(model.forecast, t) : null;
    return {
        posted: t <= nowMs ? postedAt(model.posted, t) : null,
        down: t <= nowMs && isDownAt(model.posted, t),
        usual: cell ? formatWaitRange(cell.p25, cell.p75) : null,
        forecast: ahead ? `~${roundToPostedStep(ahead.wait)} min` : null,
        forecastRange: ahead ? formatWaitRange(ahead.lower, ahead.upper) : null,
    };
}

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------

/** One sentence that stands in for the day chart. */
export function describeOutlook(model: OutlookModel, hours: HourAhead[], profile: TypicalProfile | null, weekday: number): string {
    const parts: string[] = [];
    const readings = model.posted.runs.flat();
    if (readings.length > 1) {
        const lo = Math.min(...readings.map((r) => r.wait));
        const hi = Math.max(...readings.map((r) => r.wait));
        parts.push(lo === hi ? `Posted waits have held at ${lo} minutes today.` : `Posted waits have ranged from ${lo} to ${hi} minutes today.`);
    }
    if (hours.length > 0) {
        parts.push(`Forecast: ${hours.map((h) => `about ${h.wait} minutes at ${formatParkTime(new Date(h.t))}`).join(", ")}.`);
    }
    const summary = typicalDaySummary(profile, weekday);
    if (summary) {
        parts.push(`On a usual day like this it peaks near ${roundToPostedStep(summary.peak.wait)} minutes around ${formatMinuteOfDay(summary.peak.minuteOfDay)}.`);
    }
    return parts.join(" ");
}

export interface RangeSummary {
    /** Operating readings in the range. */
    readings: number;
    low: number;
    high: number;
    first: Reading;
    last: Reading;
    /** Times the posted number changed while the ride was running. */
    changes: number;
}

/** The posted waits in a range at a glance; null when none were posted. */
export function rangeSummary(series: PostedSeries): RangeSummary | null {
    const all = series.runs.flat();
    if (all.length === 0) return null;
    const waits = all.map((r) => r.wait);
    let changes = 0;
    for (const run of series.runs) for (let i = 1; i < run.length; i++) if (run[i].wait !== run[i - 1].wait) changes++;
    return { readings: all.length, low: Math.min(...waits), high: Math.max(...waits), first: all[0], last: all[all.length - 1], changes };
}
