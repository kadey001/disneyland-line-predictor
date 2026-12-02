/**
 * Walk-forward backtest for the web app's pattern forecast (src/lib/typical.ts).
 *
 * Project rule (docs/review-and-roadmap-2026-10.md, Part 3): nothing forecasts
 * in the UI unless it beats persistence — "the posted wait stays what it is" —
 * out of sample. This script grades exactly the code the app runs:
 *
 *   for each test day D, per ride:
 *     profile  = buildTypicalProfile(history from the 28 days before D)
 *     for each 15-min anchor in D while the ride is operating:
 *       compare, at +30/60/120/240 min, the actual posted wait against
 *         persistence   (current posted wait)
 *         climatology   (usual wait for the target slot)
 *         pattern       (patternForecast: today's smoothed offset from usual,
 *                        fading back to the usual curve)
 *
 * Usage:
 *   npx tsx scripts/backtest-usual-forecast.ts [--days 84] [--test-days 42] [--refresh]
 *
 * History is read from the public wait-times API (WAIT_TIMES_API_URL) and
 * cached in the OS temp dir for six hours.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RideHistoryEntry, WaitTimesResponse } from "../src/lib/types";
import { pacificParts } from "../src/lib/pacific-time";
import { ANOMALY_DECAY_MIN, buildTypicalProfile, patternForecast, rideAdvice, smoothedAnomaly, typicalAt } from "../src/lib/typical";

const API = (process.env.WAIT_TIMES_API_URL || "https://wait-times-api-602235714983.us-west2.run.app").replace(/\/$/, "");
const args = process.argv.slice(2);
const argNum = (flag: string, fallback: number) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
const DAYS = argNum("--days", 84);
const TEST_DAYS = argNum("--test-days", 42);
const TRAIN_DAYS = argNum("--train-days", 28);
const REFRESH = args.includes("--refresh");

const HORIZONS = [30, 60, 120, 240];
const DECAYS = [120, 500];
/** Column key for "anchor on the single live reading" (smoothing off). */
const RAW = -1;
const CACHE_DIR = join(tmpdir(), "linemagic-backtest");
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

async function getJson<T>(url: string): Promise<T> {
    // Multi-week windows are heavy for the API; give a failed request two more tries.
    for (let attempt = 1; ; attempt++) {
        const res = await fetch(url, { headers: { "User-Agent": "LineMagic-Backtest/1.0" } });
        if (res.ok) return (await res.json()) as T;
        if (attempt >= 3 || res.status < 500) throw new Error(`${res.status} ${res.statusText} for ${url}`);
        await new Promise((r) => setTimeout(r, attempt * 3000));
    }
}

async function rideHistory(rideId: string): Promise<RideHistoryEntry[]> {
    mkdirSync(CACHE_DIR, { recursive: true });
    const file = join(CACHE_DIR, `${rideId}-${DAYS}d.json`);
    if (!REFRESH && existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_MAX_AGE_MS) {
        return JSON.parse(readFileSync(file, "utf8")) as RideHistoryEntry[];
    }
    let data: WaitTimesResponse;
    try {
        data = await getJson<WaitTimesResponse>(`${API}/wait-times?ride_id=${rideId}&window_hours=${DAYS * 24}`);
    } catch (err) {
        if (!existsSync(file)) throw err;
        console.warn(`  (using stale cache for ${rideId}: ${(err as Error).message})`);
        return JSON.parse(readFileSync(file, "utf8")) as RideHistoryEntry[];
    }
    const history = data.groupedRidesHistory?.[rideId] ?? [];
    writeFileSync(file, JSON.stringify(history));
    return history;
}

interface Sample {
    t: number;
    wait: number;
    dayKey: string;
}

/** Operating samples only, oldest first, with their Pacific day. */
function operatingSamples(history: RideHistoryEntry[]): Sample[] {
    const out: Sample[] = [];
    for (const h of history) {
        if (h.waitTime === null || h.waitTime === undefined || h.status !== "OPERATING") continue;
        const t = Date.parse(h.snapshotTime);
        if (isNaN(t)) continue;
        out.push({ t, wait: h.waitTime, dayKey: pacificParts(new Date(t)).dayKey });
    }
    return out.sort((a, b) => a.t - b.t);
}

function addDays(dayKey: string, delta: number): string {
    const d = new Date(`${dayKey}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
}

/** Posted wait nearest to `t`, if the ride was operating within ±6 minutes of it. */
function actualAt(samples: Sample[], t: number): number | null {
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].t < t) lo = mid + 1;
        else hi = mid;
    }
    let best: Sample | null = null;
    for (const i of [lo - 1, lo]) {
        const s = samples[i];
        if (s && (!best || Math.abs(s.t - t) < Math.abs(best.t - t))) best = s;
    }
    return best && Math.abs(best.t - t) <= 6 * 60000 ? best.wait : null;
}

class Score {
    n = 0;
    private abs = 0;
    private hit = 0;
    add(pred: number, actual: number, band?: [number, number]) {
        this.n++;
        this.abs += Math.abs(pred - actual);
        if (band && actual >= band[0] && actual <= band[1]) this.hit++;
    }
    get mae() { return this.n ? this.abs / this.n : NaN; }
    get coverage() { return this.n ? this.hit / this.n : NaN; }
}

async function main() {
    const overview = await getJson<WaitTimesResponse>(`${API}/wait-times?window_hours=1`);
    const rides = overview.attractionAtlas.flatMap((p) => p.rides);
    console.log(`Backtesting ${rides.length} rides · ${DAYS} days of history · last ${TEST_DAYS} days as test · ${TRAIN_DAYS}-day profiles\n`);

    const persistence = new Map<number, Score>();
    const climatology = new Map<number, Score>();
    const pattern = new Map<string, Score>(); // `${decay}:${horizon}`
    // Per test week, at the shipped decay: does the pattern forecast beat persistence?
    const weekly = new Map<string, { pers: Score; pat: Score }>();
    for (const h of HORIZONS) {
        persistence.set(h, new Score());
        climatology.set(h, new Score());
        for (const d of [...DECAYS, ANOMALY_DECAY_MIN, RAW]) pattern.set(`${d}:${h}`, new Score());
    }

    const below = new Map<number, number>();
    const newAdvice = () => ({ n: 0, right: 0, wrong: 0, predicted: 0, realised: 0 });
    const adviceScore = { go: newAdvice(), wait: newAdvice() };
    let anchors = 0;

    for (const ride of rides) {
        const history = await rideHistory(ride.rideId);
        const samples = operatingSamples(history);
        const dayKeys = Array.from(new Set(samples.map((s) => s.dayKey))).sort();
        const testDays = dayKeys.slice(-TEST_DAYS - 1, -1); // drop today (partial)
        let rows = 0;

        for (const day of testDays) {
            const profile = buildTypicalProfile(history, { beforeDayKey: day, sinceDayKey: addDays(day, -TRAIN_DAYS) });
            const daySamples = samples.filter((s) => s.dayKey === day);
            const dayEntries = daySamples.map((x) => ({ t: x.t, entry: { snapshotTime: new Date(x.t).toISOString(), waitTime: x.wait, status: "OPERATING" } as RideHistoryEntry }));
            let recentStart = 0;
            let lastGrid = -1;
            for (const s of daySamples) {
                const grid = Math.floor(s.t / (15 * 60000));
                if (grid === lastGrid) continue;
                lastGrid = grid;
                const now = new Date(s.t);
                if (!typicalAt(profile, now)) continue;

                // What the app would have had at this moment: today's earlier readings.
                while (recentStart < dayEntries.length && s.t - dayEntries[recentStart].t > 240 * 60000) recentStart++;
                const recent: RideHistoryEntry[] = [];
                for (let i = recentStart; i < dayEntries.length && dayEntries[i].t < s.t; i++) recent.push(dayEntries[i].entry);
                const anomaly = smoothedAnomaly(profile, now, s.wait, recent) ?? undefined;

                const byDecay = new Map<number, ReturnType<typeof patternForecast>>();
                const base = { stepMin: 30, maxHorizonMin: 240 };
                for (const d of new Set([...DECAYS, ANOMALY_DECAY_MIN])) {
                    byDecay.set(d, patternForecast(profile, now, s.wait, { ...base, decayMin: d, anomaly }));
                }
                byDecay.set(RAW, patternForecast(profile, now, s.wait, { ...base, smoothingMin: 0 }));

                // Grade the advice the app would have shown ("Go now" / "Better later").
                const advice = rideAdvice(patternForecast(profile, now, s.wait, { anomaly }), s.wait);
                if (advice && advice.kind !== "steady" && advice.at && advice.wait !== undefined) {
                    const then = actualAt(samples, Date.parse(advice.at));
                    if (then !== null) {
                        const a = adviceScore[advice.kind];
                        a.n++;
                        a.predicted += advice.wait - s.wait;
                        a.realised += then - s.wait;
                        if (advice.kind === "go" ? then >= s.wait + 5 : then <= s.wait - 5) a.right++;
                        if (advice.kind === "go" ? then <= s.wait - 5 : then >= s.wait + 5) a.wrong++;
                    }
                }
                anchors++;

                for (const h of HORIZONS) {
                    const target = s.t + h * 60000;
                    const actual = actualAt(samples, target);
                    const usual = typicalAt(profile, new Date(target));
                    if (actual === null || !usual) continue;
                    // Only score rows every method can answer, so the MAEs are comparable.
                    const points = new Map<number, { wait: number; lower: number; upper: number }>();
                    let complete = true;
                    for (const [d, fc] of byDecay) {
                        const p = fc.find((x) => x.horizonMin === h);
                        if (!p) { complete = false; break; }
                        points.set(d, p);
                    }
                    if (!complete) continue;

                    rows++;
                    persistence.get(h)!.add(s.wait, actual);
                    climatology.get(h)!.add(usual.p50, actual);
                    for (const [d, p] of points) pattern.get(`${d}:${h}`)!.add(p.wait, actual, [p.lower, p.upper]);
                    const shippedPoint = points.get(ANOMALY_DECAY_MIN)!;
                    if (actual < shippedPoint.lower) below.set(h, (below.get(h) ?? 0) + 1);

                    const week = `${h}:${Math.floor((Date.parse(`${day}T12:00:00Z`) / 86400000 + 3) / 7)}`;
                    if (!weekly.has(week)) weekly.set(week, { pers: new Score(), pat: new Score() });
                    weekly.get(week)!.pers.add(s.wait, actual);
                    weekly.get(week)!.pat.add(points.get(ANOMALY_DECAY_MIN)!.wait, actual);
                }
            }
        }
        console.log(`  ${ride.rideName.padEnd(52)} ${String(samples.length).padStart(6)} samples  ${String(rows).padStart(6)} scored rows`);
    }

    const pct = (model: number, base: number) => `${(((base - model) / base) * 100).toFixed(0).padStart(4)}%`;
    const f = (v: number) => v.toFixed(1).padStart(6);

    console.log("\nMAE in minutes (lower is better); % = improvement over persistence\n");
    const cols = [RAW, ...Array.from(new Set([...DECAYS, ANOMALY_DECAY_MIN])).sort((a, b) => a - b)];
    console.log(["horizon", "rows", "persist", "usual", ...cols.map((d) => (d === RAW ? "unsmoothed" : `decay=${d}`))].map((s) => s.padStart(13)).join(""));
    for (const h of HORIZONS) {
        const base = persistence.get(h)!;
        const cells = [
            `+${h} min`,
            String(base.n),
            f(base.mae),
            `${f(climatology.get(h)!.mae)} ${pct(climatology.get(h)!.mae, base.mae)}`,
            ...cols.map((d) => `${f(pattern.get(`${d}:${h}`)!.mae)} ${pct(pattern.get(`${d}:${h}`)!.mae, base.mae)}`),
        ];
        console.log(cells.map((s) => s.padStart(13)).join(""));
    }

    console.log(`\nShipped setting: decay=${ANOMALY_DECAY_MIN} min, smoothed anchor`);
    console.log(["horizon", "MAE", "vs persist", "band cover", "below band", "weeks won"].map((s) => s.padStart(13)).join(""));
    let gateFailed = false;
    for (const h of HORIZONS) {
        const base = persistence.get(h)!;
        const shipped = pattern.get(`${ANOMALY_DECAY_MIN}:${h}`)!;
        const weeks = Array.from(weekly.entries()).filter(([k]) => k.startsWith(`${h}:`)).map(([, v]) => v);
        const won = weeks.filter((w) => w.pat.mae < w.pers.mae).length;
        console.log([`+${h} min`, f(shipped.mae), pct(shipped.mae, base.mae), `${(shipped.coverage * 100).toFixed(0)}%`, `${(((below.get(h) ?? 0) / shipped.n) * 100).toFixed(0)}%`, `${won}/${weeks.length}`].map((s) => s.padStart(13)).join(""));
        if (!(shipped.mae < base.mae)) gateFailed = true;
    }

    console.log(`
Advice shown on ${(((adviceScore.go.n + adviceScore.wait.n) / anchors) * 100).toFixed(0)}% of ${anchors} moments`);
    console.log(["advice", "times", "moved as said", "moved against", "predicted", "realised"].map((s) => s.padStart(15)).join(""));
    for (const [kind, a] of [["Go now", adviceScore.go], ["Better later", adviceScore.wait]] as const) {
        const sign = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} min`;
        // Advice has to be right far more often than not to be worth showing.
        if (a.n > 0 && a.right / a.n < 0.65) gateFailed = true;
        console.log([kind, String(a.n), `${((a.right / a.n) * 100).toFixed(0)}%`, `${((a.wrong / a.n) * 100).toFixed(0)}%`, sign(a.predicted / a.n), sign(a.realised / a.n)].map((s) => s.padStart(15)).join(""));
    }

    if (gateFailed) {
        console.error("\nGATE FAILED: the pattern forecast must beat persistence at every horizon, and its advice must hold at least 65% of the time.");
        process.exit(1);
    }
    console.log("\nGate passed: the pattern forecast beats persistence at every horizon and its advice holds up.");
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
