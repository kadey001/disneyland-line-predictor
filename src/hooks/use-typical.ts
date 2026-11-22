import { useEffect, useState } from "react";
import type { TypicalProfile, TypicalProfiles } from "@/lib/typical";

interface TypicalResponse {
    windowDays: number;
    generatedAt: string;
    profiles: TypicalProfiles;
}

// Profiles change once a day, so one fetch per page session is plenty. Kept at
// module scope so navigating between the grid and a ride reuses what's loaded.
const loaded: TypicalProfiles = {};
let allLoaded = false;
const pending = new Map<string, Promise<void>>();
// Requests that have finished, successfully or not ("*" = the all-rides one).
const settled = new Set<string>();
const subscribers = new Set<() => void>();

function load(rideId?: string): Promise<void> {
    const key = rideId ?? "*";
    const existing = pending.get(key);
    if (existing) return existing;

    const request = fetch(rideId ? `/api/typical?ride_id=${encodeURIComponent(rideId)}` : "/api/typical")
        .then(async (response) => {
            if (!response.ok) return;
            const body = (await response.json()) as TypicalResponse;
            Object.assign(loaded, body.profiles ?? {});
            if (!rideId) allLoaded = true;
            subscribers.forEach((notify) => notify());
        })
        .catch(() => {
            // "Usual" context is an enhancement: without it the page still works.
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
        if (!allLoaded) load();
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
    return { profile, isLoading: !profile && !settled.has(rideId) && !settled.has("*") };
}
