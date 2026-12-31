import { unstable_cache } from "next/cache";
import { pacificParts } from "./pacific-time";
import { buildTypicalProfile, type TypicalProfile, type TypicalProfiles } from "./typical";
import { fetchUpstream, loadWaitTimes } from "./wait-times-server";

/**
 * Builds and caches each ride's usual-wait profile from the last four weeks of
 * posted waits. The raw history behind a profile (~8k samples per ride) never
 * leaves the server — clients get the ~100 summary cells.
 *
 * Four weeks of history is a slow upstream query (10 s+ per ride on a bad day),
 * so nothing here makes a visitor wait for a full rebuild:
 *   - a profile that has gone stale is served as-is while it rebuilds
 *     (it changes by one day in 28);
 *   - the all-rides call returns whatever is ready within a time budget and
 *     reports how many are still building, so the client can ask again;
 *   - builds run through one small queue, however many requests ask for them;
 *   - finished profiles also go to Next's Data Cache, so on a serverless host a
 *     new instance (or a restarted server) reads them back instead of repeating
 *     every history query.
 */

export const TYPICAL_WINDOW_DAYS = 28;
export const TYPICAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** History fetches allowed at once; the upstream database is a micro instance. */
const UPSTREAM_CONCURRENCY = 2;
const HISTORY_TIMEOUT_MS = 40_000;
/** After a failed build, leave that ride alone for a while rather than hammering upstream. */
const FAILURE_BACKOFF_MS = 2 * 60 * 1000;

interface Entry {
    profile: TypicalProfile;
    /** Park day the profile was built for (it excludes that day). */
    dayKey: string;
    builtAt: number;
}

const store = new Map<string, Entry>();
const inFlight = new Map<string, Promise<TypicalProfile>>();
const failedAt = new Map<string, number>();

// One queue for every build; a ride someone is looking at goes to the front.
const queue: (() => void)[] = [];
let running = 0;

function schedule<T>(task: () => Promise<T>, urgent: boolean): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const run = () => {
            running++;
            task()
                .then(resolve, reject)
                .finally(() => {
                    running--;
                    queue.shift()?.();
                });
        };
        if (running < UPSTREAM_CONCURRENCY) run();
        else if (urgent) queue.unshift(run);
        else queue.push(run);
    });
}

function isFresh(entry: Entry | undefined, todayKey: string, nowMs: number): boolean {
    return !!entry && entry.dayKey === todayKey && nowMs - entry.builtAt < TYPICAL_CACHE_TTL_MS;
}

/** Carries a profile past the durable cache without storing it. */
class EmptyProfile extends Error {
    constructor(readonly profile: TypicalProfile) {
        super("No history for this ride");
    }
}

/**
 * Builds one profile, or reads it back if any instance already built it for
 * this park day. The day is part of the key, so unlike live waits a stored copy
 * can't be served as something it isn't. An empty profile is not stored: it may
 * just be an upstream gap, and would otherwise stick for the day.
 */
const buildProfile = unstable_cache(
    async (rideId: string, todayKey: string): Promise<TypicalProfile> => {
        const data = await fetchUpstream({ rideId, windowHours: TYPICAL_WINDOW_DAYS * 24 }, HISTORY_TIMEOUT_MS);
        // Today is excluded: "usual" is what today gets compared against.
        const profile = buildTypicalProfile(data.groupedRidesHistory?.[rideId] ?? [], {
            beforeDayKey: todayKey,
            windowDays: TYPICAL_WINDOW_DAYS,
        });
        if (profile.days.weekday + profile.days.weekend === 0) throw new EmptyProfile(profile);
        return profile;
    },
    // Bump the version whenever the profile's shape or maths changes.
    ["typical-profile-v1", String(TYPICAL_WINDOW_DAYS)],
    { revalidate: 2 * 24 * 60 * 60 },
);

function build(rideId: string, todayKey: string, urgent: boolean): Promise<TypicalProfile> {
    const pending = inFlight.get(rideId);
    if (pending) return pending;

    const request = schedule(() => buildProfile(rideId, todayKey).catch((error) => {
        if (error instanceof EmptyProfile) return error.profile;
        throw error;
    }), urgent)
        .then((profile) => {
            store.set(rideId, { profile, dayKey: todayKey, builtAt: Date.now() });
            failedAt.delete(rideId);
            return profile;
        })
        .catch((error) => {
            failedAt.set(rideId, Date.now());
            throw error;
        })
        .finally(() => inFlight.delete(rideId));
    inFlight.set(rideId, request);
    return request;
}

function inBackoff(rideId: string, nowMs: number): boolean {
    const at = failedAt.get(rideId);
    return at !== undefined && nowMs - at < FAILURE_BACKOFF_MS;
}

/** Starts a rebuild nobody waits for; failures are logged and retried later. */
function refreshInBackground(rideId: string, todayKey: string, nowMs: number): void {
    if (inFlight.has(rideId) || inBackoff(rideId, nowMs)) return;
    build(rideId, todayKey, false).catch((error) => {
        console.error(`Usual-wait profile failed for ${rideId}:`, error instanceof Error ? error.message : error);
    });
}

/**
 * One ride's profile. Fresh or stale, a stored profile returns at once (a
 * stale one is refreshed behind the scenes); only a ride with nothing stored
 * waits for its build, at the front of the queue.
 */
export function getTypicalProfile(rideId: string, now: Date = new Date()): Promise<TypicalProfile> {
    const todayKey = pacificParts(now).dayKey;
    const nowMs = now.getTime();
    const entry = store.get(rideId);
    if (entry) {
        if (!isFresh(entry, todayKey, nowMs)) refreshInBackground(rideId, todayKey, nowMs);
        return Promise.resolve(entry.profile);
    }
    return build(rideId, todayKey, true);
}

/** Ride ids currently in the atlas (the only ids a profile may be requested for). */
export async function knownRideIds(): Promise<string[]> {
    const { data } = await loadWaitTimes();
    return (data.attractionAtlas ?? []).flatMap((park) => park.rides.map((r) => r.rideId));
}

export interface AllProfilesResult {
    profiles: TypicalProfiles;
    /** Rides whose first profile is still being built; ask again shortly. */
    pending: number;
}

/**
 * Profiles for every ride that has one, waiting at most `budgetMs` for builds
 * in progress. A ride whose history fetch fails is simply left out — the UI
 * treats a missing profile as "no usual yet".
 */
export async function getAllTypicalProfiles(now: Date = new Date(), budgetMs = 20_000): Promise<AllProfilesResult> {
    const rideIds = await knownRideIds();
    const todayKey = pacificParts(now).dayKey;
    const nowMs = now.getTime();

    const waiting: Promise<unknown>[] = [];
    for (const rideId of rideIds) {
        const entry = store.get(rideId);
        if (isFresh(entry, todayKey, nowMs)) continue;
        if (entry) {
            refreshInBackground(rideId, todayKey, nowMs);
        } else if (inFlight.has(rideId) || !inBackoff(rideId, nowMs)) {
            waiting.push(
                build(rideId, todayKey, false).catch((error) => {
                    console.error(`Usual-wait profile failed for ${rideId}:`, error instanceof Error ? error.message : error);
                }),
            );
        }
    }

    if (waiting.length > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const budget = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, budgetMs);
        });
        await Promise.race([Promise.all(waiting), budget]);
        clearTimeout(timer);
    }

    const profiles: TypicalProfiles = {};
    let pending = 0;
    for (const rideId of rideIds) {
        const entry = store.get(rideId);
        if (entry) profiles[rideId] = entry.profile;
        else if (inFlight.has(rideId)) pending++;
    }
    return { profiles, pending };
}

/** Resolves once every build now queued or running has finished, either way. */
export async function typicalBuildsSettled(): Promise<void> {
    await Promise.allSettled(inFlight.values());
}

/** Test hook: forget everything. */
export function resetTypicalStoreForTests(): void {
    store.clear();
    inFlight.clear();
    failedAt.clear();
    queue.length = 0;
    running = 0;
}
