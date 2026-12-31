import type { LiveWaitTimeEntry, RideHistoryEntry, WaitTimesResponse } from "./types";

/**
 * Pure helpers for combining wait-times payloads. The app holds one merged
 * WaitTimesResponse per page: the all-rides overview (short history) plus, on a
 * ride's detail page, that ride's full-day history. Polls of either shape are
 * folded in here, on the server (first render) and on the client (refreshes).
 */

// Server-injected cache metadata that must never leak into app state.
type ResponseMeta = { _cachedAt?: string; _fromCache?: boolean; _cacheSource?: string };
export type RawWaitTimesResponse = WaitTimesResponse & ResponseMeta;

/** A live reading older than this is replaced by whatever the API now says. */
const LIVE_STALE_MS = 10 * 60 * 1000;

/** History older than this is dropped on merge so a long-lived tab can't grow without bound. */
export const HISTORY_RETENTION_MS = 30 * 60 * 60 * 1000;

const time = (iso: string) => new Date(iso).getTime();

function sortHistory(entries: RideHistoryEntry[]): RideHistoryEntry[] {
    return entries
        .filter((e) => e.snapshotTime && !isNaN(time(e.snapshotTime)))
        .sort((a, b) => time(a.snapshotTime) - time(b.snapshotTime));
}

/**
 * A running ride recorded at 0 minutes has no wait posted. The source feed
 * sends null for a ride that is open with nothing on its sign (common in the
 * first minutes of the day) and the collector stores that null as 0; real
 * walk-ons are posted as 5. Left as 0, such a ride tops the "shortest wait"
 * lists and drags its usual-wait profile down, so it is read as "no number".
 */
function postedWait<T extends { waitTime: number | null; status?: string }>(entry: T): T {
    return entry.waitTime === 0 && entry.status === "OPERATING" ? { ...entry, waitTime: null } : entry;
}

/**
 * Strips cache metadata, returns history sorted oldest→newest per ride, and
 * reads a running ride's 0-minute wait as "none posted" (see postedWait).
 */
export function normalizeResponse(raw: RawWaitTimesResponse): WaitTimesResponse {
    const { _cachedAt, _fromCache, _cacheSource, ...data } = raw;
    void _cachedAt; void _fromCache; void _cacheSource;

    const groupedRidesHistory: WaitTimesResponse["groupedRidesHistory"] = {};
    for (const [rideId, entries] of Object.entries(data.groupedRidesHistory ?? {})) {
        groupedRidesHistory[rideId] = sortHistory(entries ?? []).map(postedWait);
    }

    return {
        ...data,
        liveWaitTime: (data.liveWaitTime ?? []).map(postedWait),
        attractionAtlas: data.attractionAtlas ?? [],
        groupedRidesHistory,
    };
}

/**
 * Merges a keyed time series ride-by-ride, de-duplicating on the entry's time
 * key. A response that omits a ride leaves that ride's existing series alone —
 * so the 4 h overview poll can't shrink a ride's 24 h series back to 4 h.
 */
function mergeSeries<T>(
    prev: Record<string, T[]> | undefined,
    next: Record<string, T[]> | undefined,
    timeOf: (entry: T) => string,
    keepSince?: number,
): Record<string, T[]> | undefined {
    if (!prev && !next) return undefined;
    const merged: Record<string, T[]> = { ...(prev ?? {}) };
    for (const [rideId, incoming] of Object.entries(next ?? {})) {
        const byTime = new Map<string, T>();
        for (const e of merged[rideId] ?? []) byTime.set(timeOf(e), e);
        for (const e of incoming ?? []) byTime.set(timeOf(e), e);
        merged[rideId] = Array.from(byTime.values()).sort((a, b) => time(timeOf(a)) - time(timeOf(b)));
    }
    if (keepSince !== undefined) {
        for (const rideId of Object.keys(merged)) {
            const series = merged[rideId];
            if (series.length && time(timeOf(series[0])) < keepSince) {
                merged[rideId] = series.filter((e) => time(timeOf(e)) >= keepSince);
            }
        }
    }
    return merged;
}

export function mergeWaitTimesData(
    prevData: WaitTimesResponse | null | undefined,
    newData: WaitTimesResponse,
    now: number = Date.now(),
): WaitTimesResponse {
    if (!prevData) return newData;

    // Live waits: union of both lists by rideId (so a ride that first appears
    // mid-session isn't dropped). An existing entry is replaced when the new one
    // is newer or the existing one has gone stale.
    const liveById = new Map<string, LiveWaitTimeEntry>();
    for (const ride of prevData.liveWaitTime ?? []) liveById.set(ride.rideId, ride);
    for (const ride of newData.liveWaitTime ?? []) {
        const existing = liveById.get(ride.rideId);
        if (!existing) {
            liveById.set(ride.rideId, ride);
            continue;
        }
        const existingTime = time(existing.lastUpdated);
        if (time(ride.lastUpdated) >= existingTime || now - existingTime > LIVE_STALE_MS) {
            liveById.set(ride.rideId, ride);
        }
    }

    // Predictions are a forward curve that each run rewrites, so a ride's curve
    // is replaced (not unioned) when the new payload carries one; rides the new
    // payload doesn't mention keep theirs.
    const groupedPredictions = (prevData.groupedPredictions || newData.groupedPredictions)
        ? { ...(prevData.groupedPredictions ?? {}), ...(newData.groupedPredictions ?? {}) }
        : undefined;

    const merged: WaitTimesResponse = {
        ...prevData,
        ...newData,
        liveWaitTime: Array.from(liveById.values()),
        attractionAtlas: newData.attractionAtlas?.length ? newData.attractionAtlas : prevData.attractionAtlas,
        groupedRidesHistory: mergeSeries(
            prevData.groupedRidesHistory,
            newData.groupedRidesHistory,
            (e) => e.snapshotTime,
            now - HISTORY_RETENTION_MS,
        ) ?? {},
    };

    const measured = mergeSeries(
        prevData.groupedMeasuredWaits,
        newData.groupedMeasuredWaits,
        (e) => e.bucketStart,
        now - HISTORY_RETENTION_MS,
    );
    if (measured) merged.groupedMeasuredWaits = measured;
    if (groupedPredictions) merged.groupedPredictions = groupedPredictions;

    return merged;
}
