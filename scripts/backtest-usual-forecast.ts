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
 *         pattern       (patternForecast: anchored on now, decaying to usual)
 *
 * Usage:
 *   npx tsx scripts/backtest-usual-forecast.ts [--days 56] [--test-days 21] [--refresh]
 *
 * History is read from the public wait-times API (WAIT_TIMES_API_URL) and
 * cached in the OS temp dir for six hours.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RideHistoryEntry, WaitTimesResponse } from "../src/lib/types";
import { pacificParts } from "../src/lib/pacific-time";
import { ANOMALY_DECAY_MIN, buildTypicalProfile, patternForecast, typicalAt } from "../src/lib/typical";

const API = (process.env.WAIT_TIMES_API_URL || "https://wait-times-api-602235714983.us-west2.run.app").replace(/\/$/, "");
const args = process.argv.slice(2);
const argNum = (flag: string, fallback: number) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
const DAYS = argNum("--days", 56);
const TEST_DAYS = argNum("--test-days", 21);
const TRAIN_DAYS = argNum("--train-days", 28);
const REFRESH = args.includes("--refresh");

const HORIZONS = [30, 60, 120, 240];
const DECAYS = [45, 90, 180, 240, 480];
const CACHE_DIR = join(tmpdir(), "linemagic-backtest");
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

async function getJson<T>(url: string): Promise<T> {
    const res = await fetch(url, { headers: { "User-Agent": "LineMagic-Backtest/1.0" } });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
    return (await res.json()) as T;
}

async function rideHistory(rideId: string): Promise<RideHistoryEntry[]> {
    mkdirSync(CACHE_DIR, { recursive: true });
    const file = join(CACHE_DIR, `${rideId}-${DAYS}d.json`);
    if (!REFRESH && existsSync(file) && Date.now() - statSync(file).mtimeMs < CACHE_MAX_AGE_MS) {
        return JSON.parse(readFileSync(file, "utf8")) as RideHistoryEntry[];
    }
    const data = await getJson<WaitTimesResponse>(`${API}/wait-times?ride_id=${rideId}&window_hours=${DAYS * 24}`);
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
        for (const d of [...DECAYS, ANOMALY_DECAY_MIN]) pattern.set(`${d}:${h}`, new Score());
    }

    for (const ride of rides) {
        const history = await rideHistory(ride.rideId);
        const samples = operatingSamples(history);
        const dayKeys = Array.from(new Set(samples.map((s) => s.dayKey))).sort();
        const testDays = dayKeys.slice(-TEST_DAYS - 1, -1); // drop today (partial)
        let rows = 0;

        for (const day of testDays) {
            const profile = buildTypicalProfile(history, { beforeDayKey: day, sinceDayKey: addDays(day, -TRAIN_DAYS) });
            const daySamples = samples.filter((s) => s.dayKey === day);
            let lastGrid = -1;
            for (const s of daySamples) {
                const grid = Math.floor(s.t / (15 * 60000));
                if (grid === lastGrid) continue;
                lastGrid = grid;
                const now = new Date(s.t);
                if (!typicalAt(profile, now)) continue;

                const byDecay = new Map<number, ReturnType<typeof patternForecast>>();
                for (const d of new Set([...DECAYS, ANOMALY_DECAY_MIN])) {
                    byDecay.set(d, patternForecast(profile, now, s.wait, { stepMin: 30, maxHorizonMin: 240, decayMin: d }));
                }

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
    console.log(["horizon", "rows", "persist", "climat", ...DECAYS.map((d) => `tau=${d}`)].map((s) => s.padStart(13)).join(""));
    for (const h of HORIZONS) {
        const base = persistence.get(h)!;
        const cells = [
            `+${h} min`,
            String(base.n),
            f(base.mae),
            `${f(climatology.get(h)!.mae)} ${pct(climatology.get(h)!.mae, base.mae)}`,
            ...DECAYS.map((d) => `${f(pattern.get(`${d}:${h}`)!.mae)} ${pct(pattern.get(`${d}:${h}`)!.mae, base.mae)}`),
        ];
        console.log(cells.map((s) => s.padStart(13)).join(""));
    }

    console.log(`\nShipped setting: tau=${ANOMALY_DECAY_MIN} min`);
    console.log(["horizon", "MAE", "vs persist", "band cover", "weeks won"].map((s) => s.padStart(13)).join(""));
    let gateFailed = false;
    for (const h of HORIZONS) {
        const base = persistence.get(h)!;
        const shipped = pattern.get(`${ANOMALY_DECAY_MIN}:${h}`)!;
        const weeks = Array.from(weekly.entries()).filter(([k]) => k.startsWith(`${h}:`)).map(([, v]) => v);
        const won = weeks.filter((w) => w.pat.mae < w.pers.mae).length;
        console.log([`+${h} min`, f(shipped.mae), pct(shipped.mae, base.mae), `${(shipped.coverage * 100).toFixed(0)}%`, `${won}/${weeks.length}`].map((s) => s.padStart(13)).join(""));
        if (h >= 60 && !(shipped.mae < base.mae)) gateFailed = true;
    }

    if (gateFailed) {
        console.error("\nGATE FAILED: the pattern forecast does not beat persistence at every horizon >= 60 min.");
        process.exit(1);
    }
    console.log("\nGate passed: the pattern forecast beats persistence at every horizon >= 60 min.");
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
