import type { RideHistoryEntry } from "./types";
import { pacificParts } from "./pacific-time";

/**
 * "Usual wait" climatology and the pattern forecast built on it.
 *
 * For every (day type, half-hour of the park day) cell we keep the typical
 * posted wait and its normal range (P25–P75) across the last few weeks. That
 * answers "is 40 minutes a lot for this ride at this hour?" — the comparison a
 * guest actually means, unlike "today's average", which mostly tracks the time
 * of day (docs/prediction-methods-explainer.md §4).
 *
 * The climatology alone is a poor forecaster because it ignores the live
 * number, so `patternForecast` anchors on the current posted wait and relaxes
 * toward the usual curve as the horizon grows. It is validated against
 * persistence in scripts/backtest-usual-forecast.ts, and the UI only uses it
 * when the trained model's forecast (groupedPredictions) is absent.
 */

export const SLOT_MINUTES = 30;
export const SLOTS_PER_DAY = (24 * 60) / SLOT_MINUTES;

/** A cell needs this many distinct days behind it before we trust it. */
export const MIN_DAYS_PER_CELL = 4;

export type DayType = "weekday" | "weekend";

/** Fri–Sun run as one crowd regime, Mon–Thu as another. */
export function dayTypeOf(weekday: number): DayType {
    return weekday === 0 || weekday >= 5 ? "weekend" : "weekday";
}

export interface TypicalCell {
    p25: number;
    p50: number;
    p75: number;
    /** Distinct days that contributed to this cell. */
    n: number;
}

export interface TypicalProfile {
    /** Days of history the profile was asked to cover. */
    windowDays: number;
    /** Distinct days with any operating sample, per day type. */
    days: Record<DayType, number>;
    /** SLOTS_PER_DAY cells per day type; null = not enough data (usually: closed). */
    weekday: (TypicalCell | null)[];
    weekend: (TypicalCell | null)[];
}

export type TypicalProfiles = Record<string, TypicalProfile>;

function quantile(sorted: number[], q: number): number {
    if (sorted.length === 1) return sorted[0];
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export interface BuildProfileOptions {
    /** Only use samples from Pacific days strictly before this "YYYY-MM-DD". */
    beforeDayKey?: string;
    /** Only use samples from Pacific days on or after this "YYYY-MM-DD". */
    sinceDayKey?: string;
    windowDays?: number;
    minDays?: number;
}

/**
 * Builds a ride's usual-wait profile from posted-wait history. Each day
 * contributes one value per half-hour slot (its mean while operating), so a day
 * with dense sampling doesn't outweigh a sparse one; the cell then holds the
 * quartiles across days.
 */
export function buildTypicalProfile(history: RideHistoryEntry[], opts: BuildProfileOptions = {}): TypicalProfile {
    const minDays = opts.minDays ?? MIN_DAYS_PER_CELL;
    // dayType -> slot -> dayKey -> [sum, count]
    const acc: Record<DayType, Map<string, [number, number]>[]> = {
        weekday: Array.from({ length: SLOTS_PER_DAY }, () => new Map()),
        weekend: Array.from({ length: SLOTS_PER_DAY }, () => new Map()),
    };
    const daysSeen: Record<DayType, Set<string>> = { weekday: new Set(), weekend: new Set() };

    for (const h of history ?? []) {
        if (h.waitTime === null || h.waitTime === undefined) continue;
        if (h.status !== undefined && h.status !== "OPERATING") continue;
        const t = new Date(h.snapshotTime);
        if (isNaN(t.getTime())) continue;
        const { dayKey, weekday, minuteOfDay } = pacificParts(t);
        if (opts.beforeDayKey && dayKey >= opts.beforeDayKey) continue;
        if (opts.sinceDayKey && dayKey < opts.sinceDayKey) continue;
        const type = dayTypeOf(weekday);
        const slot = Math.min(SLOTS_PER_DAY - 1, Math.floor(minuteOfDay / SLOT_MINUTES));
        const byDay = acc[type][slot];
        const cur = byDay.get(dayKey);
        if (cur) {
            cur[0] += h.waitTime;
            cur[1] += 1;
        } else {
            byDay.set(dayKey, [h.waitTime, 1]);
        }
        daysSeen[type].add(dayKey);
    }

    const toCells = (slots: Map<string, [number, number]>[]): (TypicalCell | null)[] =>
        slots.map((byDay) => {
            if (byDay.size < minDays) return null;
            const means = Array.from(byDay.values(), ([sum, n]) => sum / n).sort((a, b) => a - b);
            return {
                p25: round1(quantile(means, 0.25)),
                p50: round1(quantile(means, 0.5)),
                p75: round1(quantile(means, 0.75)),
                n: means.length,
            };
        });

    return {
        windowDays: opts.windowDays ?? 0,
        days: { weekday: daysSeen.weekday.size, weekend: daysSeen.weekend.size },
        weekday: toCells(acc.weekday),
        weekend: toCells(acc.weekend),
    };
}

function cellsFor(profile: TypicalProfile, weekday: number): (TypicalCell | null)[] {
    return profile[dayTypeOf(weekday)] ?? [];
}

function lerpCell(a: TypicalCell, b: TypicalCell, f: number): TypicalCell {
    const mix = (x: number, y: number) => x + (y - x) * f;
    return { p25: mix(a.p25, b.p25), p50: mix(a.p50, b.p50), p75: mix(a.p75, b.p75), n: Math.min(a.n, b.n) };
}

/** Usual wait for a day type at a minute of the day, interpolated between slot centres. */
export function typicalAtMinute(cells: (TypicalCell | null)[], minuteOfDay: number): TypicalCell | null {
    const slot = Math.min(SLOTS_PER_DAY - 1, Math.max(0, Math.floor(minuteOfDay / SLOT_MINUTES)));
    const own = cells[slot];
    if (!own) return null;
    const centre = slot * SLOT_MINUTES + SLOT_MINUTES / 2;
    const neighbour = minuteOfDay >= centre ? cells[slot + 1] : cells[slot - 1];
    if (!neighbour) return own;
    return lerpCell(own, neighbour, Math.abs(minuteOfDay - centre) / SLOT_MINUTES);
}

/** Usual wait for this ride at a given instant (park time decides day type and slot). */
export function typicalAt(profile: TypicalProfile | null | undefined, at: Date): TypicalCell | null {
    if (!profile) return null;
    const { weekday, minuteOfDay } = pacificParts(at);
    return typicalAtMinute(cellsFor(profile, weekday), minuteOfDay);
}

export type UsualKind = "quieter" | "busier" | "typical";

export interface UsualVerdict {
    kind: UsualKind;
    /** Usual (median) wait for this slot, rounded to a whole minute. */
    usual: number;
    /** Live minus usual, in whole minutes (negative = shorter line than usual). */
    delta: number;
    label: string;
    /** Short form for cards, e.g. "15 min under usual". */
    short: string;
    color: string;
}

/**
 * Three-way verdict from the explainer: outside the normal range AND meaningfully
 * different from the median (posted waits move in 5-minute steps, so a tight band
 * shouldn't flag a single step as unusual).
 */
export function usualVerdict(wait: number | null | undefined, cell: TypicalCell | null | undefined): UsualVerdict | null {
    if (wait === null || wait === undefined || !cell) return null;
    const usual = Math.round(cell.p50);
    const delta = Math.round(wait - cell.p50);
    const meaningful = Math.abs(delta) >= 5 && Math.abs(delta) / Math.max(cell.p50, 10) >= 0.2;
    if (meaningful && wait < cell.p25) {
        return { kind: "quieter", usual, delta, label: "Quieter than usual", short: `${Math.abs(delta)} min under usual`, color: "var(--open)" };
    }
    if (meaningful && wait > cell.p75) {
        return { kind: "busier", usual, delta, label: "Busier than usual", short: `${delta} min over usual`, color: "var(--busy)" };
    }
    return { kind: "typical", usual, delta, label: "About usual", short: "About usual", color: "var(--ink-3)" };
}

export interface TypicalCurvePoint {
    minuteOfDay: number;
    p25: number;
    p50: number;
    p75: number;
}

/** The usual curve for one day type as chart points (slot centres), skipping empty cells. */
export function typicalCurve(profile: TypicalProfile | null | undefined, weekday: number): TypicalCurvePoint[] {
    if (!profile) return [];
    const out: TypicalCurvePoint[] = [];
    cellsFor(profile, weekday).forEach((c, i) => {
        if (c) out.push({ minuteOfDay: i * SLOT_MINUTES + SLOT_MINUTES / 2, p25: c.p25, p50: c.p50, p75: c.p75 });
    });
    return out;
}

export interface TypicalDaySummary {
    /** Minute of day the ride usually has its first / last posted wait. */
    opensAt: number;
    closesAt: number;
    peak: { minuteOfDay: number; wait: number };
    quietest: { minuteOfDay: number; wait: number };
}

/**
 * Shape of a usual day: operating window, the usual peak, and the usual quiet
 * spot. The first and last hour are left out of "quietest" because nearly
 * every ride is short at rope-drop and at close; the useful answer is the
 * quiet stretch in the middle of the day.
 */
export function typicalDaySummary(profile: TypicalProfile | null | undefined, weekday: number): TypicalDaySummary | null {
    const curve = typicalCurve(profile, weekday).filter((p) => p.minuteOfDay >= 5 * 60);
    if (curve.length < 6) return null;
    const first = curve[0];
    const last = curve[curve.length - 1];
    let peak = curve[0];
    for (const p of curve) if (p.p50 > peak.p50) peak = p;
    const inner = curve.slice(2, -2);
    let quiet = inner[0];
    for (const p of inner) if (p.p50 < quiet.p50) quiet = p;
    return {
        opensAt: first.minuteOfDay - SLOT_MINUTES / 2,
        closesAt: last.minuteOfDay + SLOT_MINUTES / 2,
        peak: { minuteOfDay: peak.minuteOfDay, wait: Math.round(peak.p50) },
        quietest: { minuteOfDay: quiet.minuteOfDay, wait: Math.round(quiet.p50) },
    };
}

export interface ForecastPoint {
    /** ISO timestamp the prediction is for. */
    time: string;
    horizonMin: number;
    wait: number;
    lower: number;
    upper: number;
}

/**
 * How quickly "today is running hot/cold" fades back to the usual curve, in
 * minutes. Chosen by walk-forward backtest (scripts/backtest-usual-forecast.ts).
 */
export const ANOMALY_DECAY_MIN = 180;

/**
 * Widens the usual P25–P75 spread so the forecast band covers about half of
 * outcomes (it's a 50% band); calibrated by the same backtest.
 */
const BAND_SCALE = 1.35;

export interface PatternForecastOptions {
    stepMin?: number;
    maxHorizonMin?: number;
    decayMin?: number;
}

/**
 * Forecast from the usual curve, anchored on the live wait: today's offset from
 * usual is carried forward and decays with the horizon, so the near term stays
 * close to what's posted now and the far term returns to the usual shape. The
 * band is the usual P25–P75 spread, widening from zero as the anchor fades.
 * Stops where the ride is usually closed.
 */
export function patternForecast(
    profile: TypicalProfile | null | undefined,
    now: Date,
    currentWait: number | null | undefined,
    opts: PatternForecastOptions = {},
): ForecastPoint[] {
    if (!profile || currentWait === null || currentWait === undefined) return [];
    const usualNow = typicalAt(profile, now);
    if (!usualNow) return [];
    const step = opts.stepMin ?? 15;
    const maxH = opts.maxHorizonMin ?? 240;
    const decay = opts.decayMin ?? ANOMALY_DECAY_MIN;
    const anomaly = currentWait - usualNow.p50;

    const out: ForecastPoint[] = [];
    for (let h = step; h <= maxH; h += step) {
        const at = new Date(now.getTime() + h * 60000);
        const cell = typicalAt(profile, at);
        if (!cell) break;
        const keep = Math.exp(-h / decay);
        const wait = Math.max(0, cell.p50 + anomaly * keep);
        const spread = BAND_SCALE * (1 - keep);
        // Never narrower than one posted step (5 min) once we're past the first hour.
        const floor = Math.min(5, h / 6);
        const down = Math.max((cell.p50 - cell.p25) * spread, floor);
        const up = Math.max((cell.p75 - cell.p50) * spread, floor);
        out.push({
            time: at.toISOString(),
            horizonMin: h,
            wait: round1(wait),
            lower: round1(Math.max(0, wait - down)),
            upper: round1(wait + up),
        });
    }
    return out;
}

export interface BestTimeAhead {
    time: string;
    horizonMin: number;
    wait: number;
    /** Minutes saved versus riding now. */
    saves: number;
}

/**
 * The best moment to ride in the forecast window — but only when it clearly
 * beats riding now: the saving has to exceed the forecast's own uncertainty
 * band at that point (and 10 minutes), otherwise "now" is the honest answer.
 */
export function bestTimeAhead(points: ForecastPoint[], currentWait: number | null | undefined): BestTimeAhead | null {
    if (currentWait === null || currentWait === undefined || points.length === 0) return null;
    let best: ForecastPoint | null = null;
    for (const p of points) {
        if (p.horizonMin < 30) continue;
        if (!best || p.wait < best.wait) best = p;
    }
    if (!best) return null;
    const saves = currentWait - best.wait;
    const band = best.upper - best.lower;
    if (saves < 10 || saves <= band) return null;
    return { time: best.time, horizonMin: best.horizonMin, wait: Math.round(best.wait), saves: Math.round(saves) };
}

/** Posted waits move in 5-minute steps; forecasts are shown at the same precision. */
export function roundToPostedStep(wait: number): number {
    return Math.max(0, Math.round(wait / 5) * 5);
}

export interface RideAdvice {
    kind: "wait" | "go" | "steady";
    title: string;
    detail: string;
    /** When to ride instead, for kind "wait". */
    at?: string;
}

/**
 * Turns a forecast into the one thing a guest wants to know: ride now, or come
 * back later? "Wait" needs a clearly better window (bestTimeAhead's gate); "go"
 * needs the line to be clearly climbing over the next two hours; anything in
 * between is reported as steady rather than dressed up as a tip.
 */
export function rideAdvice(points: ForecastPoint[], currentWait: number | null | undefined): RideAdvice | null {
    if (currentWait === null || currentWait === undefined || points.length < 2) return null;

    const best = bestTimeAhead(points, currentWait);
    if (best) {
        return {
            kind: "wait",
            title: "Better later",
            detail: `Should ease to about ${roundToPostedStep(best.wait)} min — roughly ${roundToPostedStep(best.saves)} min shorter than now.`,
            at: best.time,
        };
    }

    let peak: ForecastPoint | null = null;
    for (const p of points) {
        if (p.horizonMin < 30 || p.horizonMin > 120) continue;
        if (!peak || p.wait > peak.wait) peak = p;
    }
    if (peak) {
        const rise = peak.wait - currentWait;
        if (rise >= 10 && rise > (peak.upper - peak.lower) / 2) {
            return {
                kind: "go",
                title: "Go now",
                detail: `Likely to climb to about ${roundToPostedStep(peak.wait)} min.`,
                at: peak.time,
            };
        }
    }

    // A dip that doesn't clear the gate is still worth describing honestly:
    // saying "it will stay like this" under a falling curve would contradict it.
    let low: ForecastPoint | null = null;
    for (const p of points) {
        if (p.horizonMin < 30) continue;
        if (!low || p.wait < low.wait) low = p;
    }
    if (low && currentWait - low.wait >= 10) {
        return {
            kind: "steady",
            title: "No clear reason to wait",
            detail: `It may ease toward ${roundToPostedStep(low.wait)} min later, but that’s within the forecast’s margin of error.`,
        };
    }

    return {
        kind: "steady",
        title: "No better window ahead",
        detail: "The line should stay close to this for the next few hours.",
    };
}
