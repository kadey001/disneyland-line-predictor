import { useEffect, useState } from "react";
import type { TypicalProfile, TypicalProfiles } from "@/lib/typical";

interface TypicalResponse {
    windowDays: number;
    generatedAt: string;
    /** Rides whose profile is still being built server-side. */
    pending?: number;
    profiles: TypicalProfiles;
}

// Profiles change once a day, so one fetch per page session is plenty. Kept at
// module scope so navigating between the grid and a ride reuses what's loaded.
// Replaced, never mutated, when more arrive: callers memoise on its identity.
let loaded: TypicalProfiles = {};
let allLoaded = false;
const pending = new Map<string, Promise<void>>();
// Requests that have finished, successfully or not ("*" = the all-rides one).
const settled = new Set<string>();
const subscribers = new Set<() => void>();
// A cold server builds profiles a few at a time and answers with what it has;
// keep asking until the set is complete (bounded, in case a ride never builds).
const RETRY_DELAY_MS = 12_000;
const MAX_RETRIES = 25;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** Asks for the all-rides set again shortly; after MAX_RETRIES it settles for what it has. */
function retryAllLater(): void {
    if (retries >= MAX_RETRIES) {
        allLoaded = true;
        return;
    }
    retries++;
    retryTimer ??= setTimeout(() => {
        retryTimer = null;
        load();
    }, RETRY_DELAY_MS);
}

function load(rideId?: string): Promise<void> {
    const key = rideId ?? "*";
    const existing = pending.get(key);
    if (existing) return existing;

    const request = fetch(rideId ? `/api/typical?ride_id=${encodeURIComponent(rideId)}` : "/api/typical")
        .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const body = (await response.json()) as TypicalResponse;
            loaded = { ...loaded, ...(body.profiles ?? {}) };
            if (rideId) return;
            if ((body.pending ?? 0) > 0) retryAllLater();
            else allLoaded = true;
        })
        .catch(() => {
            // "Usual" context is an enhancement: without it the page still works.
            if (!rideId) retryAllLater();
        })
        .finally(() => {
            pending.delete(key);
            settled.add(key);
            subscribers.forEach((notify) => notify());
        });
    pending.set(key, request);
    return request;
}

function useProfilesVersion(): void {
    const [, setVersion] = useState(0);
    useEffect(() => {
        const notify = () => setVersion((v) => v + 1);
        subscribers.add(notify);
        return () => {
            subscribers.delete(notify);
        };
    }, []);
}

/** Usual-wait profiles for every ride (empty until the first response lands). */
export function useTypicalProfiles(): TypicalProfiles {
    useProfilesVersion();
    useEffect(() => {
        if (!allLoaded && !retryTimer) load();
    }, []);
    return loaded;
}

/**
 * One ride's usual-wait profile. `profile` is null while loading and when the
 * profile couldn't be built; `isLoading` tells the two apart.
 */
export function useTypicalProfile(rideId: string): { profile: TypicalProfile | null; isLoading: boolean } {
    useProfilesVersion();
    useEffect(() => {
        if (!loaded[rideId]) load(rideId);
    }, [rideId]);
    const profile = loaded[rideId] ?? null;
    return { profile, isLoading: !profile && !settled.has(rideId) };
}
