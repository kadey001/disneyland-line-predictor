import { useCallback, useEffect, useRef, useState } from "react";
import type { WaitTimesResponse } from "@/lib/types";
import { mergeWaitTimesData, normalizeResponse, type RawWaitTimesResponse } from "@/lib/wait-times-merge";

/** The collector writes every ~3 minutes; polling at 60 s keeps the page within a cycle of it. */
const POLL_INTERVAL_MS = 60_000;
/** Coming back to the tab refreshes immediately if the data is at least this old. */
const REFRESH_ON_RETURN_MS = 30_000;

interface UseWaitTimesDataProps {
    /** Server-rendered snapshot; when present the first paint needs no fetch. */
    initialData?: WaitTimesResponse | null;
    /** On a detail page: also keep this ride's full-day history loaded. */
    selectedRideId?: string;
}

async function requestWaitTimes(rideId?: string): Promise<WaitTimesResponse> {
    const url = rideId ? `/api/ride-wait-times?ride_id=${encodeURIComponent(rideId)}` : "/api/ride-wait-times";
    const response = await fetch(url, { method: "GET", cache: "no-store" });
    if (!response.ok) {
        throw new Error(
            response.status === 429
                ? "Too many requests — slow down a moment."
                : "Couldn't reach the wait-times service.",
        );
    }
    return normalizeResponse((await response.json()) as RawWaitTimesResponse);
}

/**
 * Live wait-times state for a page: seeds from the server render, then keeps
 * itself fresh — on an interval while the tab is visible, and immediately when
 * the tab regains focus or the network returns. A failed refresh keeps the last
 * good data on screen and reports the error alongside it.
 */
export function useWaitTimesData({ initialData = null, selectedRideId }: UseWaitTimesDataProps = {}) {
    const [data, setData] = useState<WaitTimesResponse | null>(initialData);
    const [error, setError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(!initialData);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);

    const hasData = useRef(!!initialData);
    const lastAttemptAt = useRef(0);
    const inFlight = useRef<Promise<void> | null>(null);
    // The ride whose full-day history the current data already includes.
    const rideLoaded = useRef<string | null>(null);

    const refresh = useCallback((): Promise<void> => {
        if (inFlight.current) return inFlight.current;

        const run = async () => {
            lastAttemptAt.current = Date.now();
            setIsRefreshing(true);
            if (!hasData.current) setIsLoading(true);
            try {
                // The ride's own history is fetched once per ride; after that the
                // all-rides poll keeps appending the newest samples to it.
                const needsRide = selectedRideId && rideLoaded.current !== selectedRideId ? selectedRideId : undefined;
                const [overview, ride] = await Promise.all([
                    requestWaitTimes(),
                    needsRide ? requestWaitTimes(needsRide).catch(() => null) : Promise.resolve(null),
                ]);
                setData((prev) => {
                    let next = mergeWaitTimesData(prev, overview);
                    if (ride) next = mergeWaitTimesData(next, ride);
                    return next;
                });
                if (needsRide && ride) rideLoaded.current = needsRide;
                hasData.current = true;
                setError(null);
                setLastFetchedAt(Date.now());
            } catch (err) {
                setError(err instanceof Error ? err.message : "Couldn't reach the wait-times service.");
            } finally {
                setIsLoading(false);
                setIsRefreshing(false);
                inFlight.current = null;
            }
        };

        inFlight.current = run();
        return inFlight.current;
    }, [selectedRideId]);

    useEffect(() => {
        // Always refresh once on mount: with no seed this is the initial load;
        // with one it replaces a server snapshot that may be up to a minute old.
        refresh();

        const tick = () => {
            if (document.visibilityState === "visible") refresh();
        };
        const id = setInterval(tick, POLL_INTERVAL_MS);

        const onReturn = () => {
            if (document.visibilityState !== "visible") return;
            if (Date.now() - lastAttemptAt.current >= REFRESH_ON_RETURN_MS) refresh();
        };
        document.addEventListener("visibilitychange", onReturn);
        window.addEventListener("focus", onReturn);
        window.addEventListener("online", onReturn);

        return () => {
            clearInterval(id);
            document.removeEventListener("visibilitychange", onReturn);
            window.removeEventListener("focus", onReturn);
            window.removeEventListener("online", onReturn);
        };
    }, [refresh]);

    return { data, error, isLoading, isRefreshing, lastFetchedAt, refresh };
}
