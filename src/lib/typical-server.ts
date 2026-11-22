import { pacificParts } from "./pacific-time";
import { TTLCache } from "./ttl-cache";
import { buildTypicalProfile, type TypicalProfile, type TypicalProfiles } from "./typical";
import { fetchUpstream, loadWaitTimes } from "./wait-times-server";

/**
 * Builds and caches each ride's usual-wait profile from the last four weeks of
 * posted waits. A profile changes slowly (one new day in 28), so it is cached
 * for hours; the raw history behind it (~8k samples per ride) never leaves the
 * server — clients get the ~100 summary cells.
 */

export const TYPICAL_WINDOW_DAYS = 28;
export const TYPICAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** Per-ride history fetches allowed at once; the upstream database is a micro instance. */
const UPSTREAM_CONCURRENCY = 3;
const HISTORY_TIMEOUT_MS = 20_000;

const cache = new TTLCache<TypicalProfile>(TYPICAL_CACHE_TTL_MS);
const inFlight = new Map<string, Promise<TypicalProfile>>();

function cacheKey(rideId: string, todayKey: string): string {
    // Keyed by park day so a profile never includes "today" from a stale build.
    return `${rideId}:${todayKey}`;
}

async function buildProfile(rideId: string, todayKey: string): Promise<TypicalProfile> {
    const data = await fetchUpstream({ rideId, windowHours: TYPICAL_WINDOW_DAYS * 24 }, HISTORY_TIMEOUT_MS);
    // Today is excluded: "usual" is what today gets compared against.
    return buildTypicalProfile(data.groupedRidesHistory?.[rideId] ?? [], {
        beforeDayKey: todayKey,
        windowDays: TYPICAL_WINDOW_DAYS,
    });
}

export function getTypicalProfile(rideId: string, now: Date = new Date()): Promise<TypicalProfile> {
    const todayKey = pacificParts(now).dayKey;
    const key = cacheKey(rideId, todayKey);

    const cached = cache.get(key);
    if (cached) return Promise.resolve(cached.data);

    const pending = inFlight.get(key);
    if (pending) return pending;

    const request = buildProfile(rideId, todayKey)
        .then((profile) => {
            cache.set(key, profile);
            return profile;
        })
        .finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
}

/** Ride ids currently in the atlas (the only ids a profile may be requested for). */
export async function knownRideIds(): Promise<string[]> {
    const { data } = await loadWaitTimes();
    return (data.attractionAtlas ?? []).flatMap((park) => park.rides.map((r) => r.rideId));
}

/**
 * Profiles for every ride, built a few at a time. A ride whose history fetch
 * fails is simply left out — the UI treats a missing profile as "no usual yet".
 */
export async function getAllTypicalProfiles(now: Date = new Date()): Promise<TypicalProfiles> {
    const rideIds = await knownRideIds();
    const profiles: TypicalProfiles = {};
    let next = 0;

    const worker = async () => {
        while (next < rideIds.length) {
            const rideId = rideIds[next++];
            try {
                profiles[rideId] = await getTypicalProfile(rideId, now);
            } catch (error) {
                console.error(`Usual-wait profile failed for ${rideId}:`, error instanceof Error ? error.message : error);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(UPSTREAM_CONCURRENCY, rideIds.length) }, worker));
    return profiles;
}
