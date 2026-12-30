import { useCallback, useEffect, useRef, useState } from "react";
import { nextPollDelay } from "@/lib/polling";
import type { WaitTimesResponse } from "@/lib/types";
import { mergeWaitTimesData, normalizeResponse, type RawWaitTimesResponse } from "@/lib/wait-times-merge";

/** Coming back to the tab refreshes immediately if the data is at least this old. */
const REFRESH_ON_RETURN_MS = 30_000;
/** A little over the server's own upstream timeout; without it one hung request would stop polling for good. */
const REQUEST_TIMEOUT_MS = 30_000;
/**
 * The all-rides poll carries about four hours of history. After a longer gap
 * (a laptop asleep), it can't fill the hole, so the ride's own history is
 * fetched again.
 */
const RIDE_HISTORY_GAP_MS = 3 * 60 * 60 * 1000;

const UNREACHABLE = "Couldn't reach the wait-times service.";

interface UseWaitTimesDataProps {
    /** Server-rendered snapshot; when present the first paint needs no fetch. */
    initialData?: WaitTimesResponse | null;
    /** On a detail page: also keep this ride's full-day history loaded. */
    selectedRideId?: string;
}

class RequestError extends Error {
    constructor(message: string, readonly retryAfterMs = 0) {
        super(message);
    }
}

async function requestWaitTimes(rideId?: string): Promise<WaitTimesResponse> {
    const url = rideId ? `/api/ride-wait-times?ride_id=${encodeURIComponent(rideId)}` : "/api/ride-wait-times";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (response.status === 429) {
            const seconds = Number(response.headers.get("Retry-After")) || 60;
            throw new RequestError("Too many requests — slow down a moment.", seconds * 1000);
        }
        if (!response.ok) throw new RequestError(UNREACHABLE);
        return normalizeResponse((await response.json()) as RawWaitTimesResponse);
    } catch (error) {
        // The browser's own wording ("Failed to fetch", "signal is aborted") isn't for visitors.
        throw error instanceof RequestError ? error : new RequestError(UNREACHABLE);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Live wait-times state for a page: seeds from the server render, then keeps
 * itself fresh — on an interval while the tab is visible (backing off while
 * requests fail), and immediately when the tab regains focus or the network
 * returns. A failed refresh keeps the last good data on screen and reports the
 * error alongside it.
 */
export function useWaitTimesData({ initialData = null, selectedRideId }: UseWaitTimesDataProps = {}) {
    const [data, setData] = useState<WaitTimesResponse | null>(initialData);
    const [error, setError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(!initialData);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);

    const hasData = useRef(!!initialData);
    const lastAttemptAt = useRef(0);
    const lastSuccessAt = useRef(0);
    const failures = useRef(0);
    const inFlight = useRef<{ rideId?: string; done: Promise<void> } | null>(null);
    // The ride whose full-day history the current data already includes.
    const rideLoaded = useRef<string | null>(null);
    // Set while mounted: queues the next poll, replacing any already queued.
    const scheduleNext = useRef<((delayMs: number) => void) | null>(null);

    const refresh = useCallback((): Promise<void> => {
        if (inFlight.current && inFlight.current.rideId === selectedRideId) return inFlight.current.done;

        const run = async () => {
            const startedAt = Date.now();
            lastAttemptAt.current = startedAt;
            setIsRefreshing(true);
            if (!hasData.current) setIsLoading(true);
            let retryAfterMs = 0;
            try {
                // The ride's own history is fetched once per ride; after that the
                // all-rides poll keeps appending the newest samples to it.
                const covered = rideLoaded.current === selectedRideId && startedAt - lastSuccessAt.current < RIDE_HISTORY_GAP_MS;
                const needsRide = covered ? undefined : selectedRideId;
                const [overview, ride] = await Promise.all([
                    requestWaitTimes(),
                    needsRide ? requestWaitTimes(needsRide).catch(() => null) : null,
                ]);
                setData((prev) => {
                    const next = mergeWaitTimesData(prev, overview);
                    return ride ? mergeWaitTimesData(next, ride) : next;
                });
                if (needsRide) rideLoaded.current = ride ? needsRide : null;
                hasData.current = true;
                failures.current = 0;
                lastSuccessAt.current = Date.now();
                setError(null);
                setLastFetchedAt(lastSuccessAt.current);
            } catch (err) {
                failures.current += 1;
                if (err instanceof RequestError) retryAfterMs = err.retryAfterMs;
                setError(err instanceof Error ? err.message : UNREACHABLE);
            } finally {
                if (inFlight.current === entry) {
                    inFlight.current = null;
                    setIsLoading(false);
                    setIsRefreshing(false);
                    scheduleNext.current?.(nextPollDelay(failures.current, retryAfterMs));
                }
            }
        };

        const entry: { rideId?: string; done: Promise<void> } = { rideId: selectedRideId, done: Promise.resolve() };
        inFlight.current = entry;
        entry.done = run();
        return entry.done;
    }, [selectedRideId]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const schedule = (delayMs: number) => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (document.visibilityState === "visible") refresh();
                else schedule(delayMs);
            }, delayMs);
        };
        scheduleNext.current = schedule;

        // Always refresh once on mount: with no seed this is the initial load;
        // with one it replaces a server snapshot that may be up to a minute old.
        refresh();

        const onReturn = () => {
            if (document.visibilityState !== "visible") return;
            if (Date.now() - lastAttemptAt.current >= REFRESH_ON_RETURN_MS) refresh();
        };
        const onOnline = () => {
            if (document.visibilityState === "visible") refresh();
        };
        document.addEventListener("visibilitychange", onReturn);
        window.addEventListener("focus", onReturn);
        window.addEventListener("online", onOnline);

        return () => {
            clearTimeout(timer);
            scheduleNext.current = null;
            document.removeEventListener("visibilitychange", onReturn);
            window.removeEventListener("focus", onReturn);
            window.removeEventListener("online", onOnline);
        };
    }, [refresh]);

    return { data, error, isLoading, isRefreshing, lastFetchedAt, refresh };
}
