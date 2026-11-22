import { config } from "./config";
import { TTLCache } from "./ttl-cache";
import type { WaitTimesResponse } from "./types";
import { mergeWaitTimesData, normalizeResponse } from "./wait-times-merge";

/**
 * Server-side access to the Go wait-times API, shared by the page renders and
 * the /api/ride-wait-times proxy so both see the same ≤60 s-old snapshot.
 *
 * The upstream fetch is deliberately `no-store`: Next's Data Cache is
 * stale-while-revalidate, so after a quiet period it would hand back the last
 * body it ever cached (observed: months old) and this cache would then pin it.
 */

export const LIVE_CACHE_TTL_MS = 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 25_000;
const USER_AGENT = "LineMagic-Web/1.0";

const RIDE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ride ids are themeparks.wiki UUIDs; anything else never reaches the upstream or a cache key. */
export function isValidRideId(value: string | null | undefined): value is string {
    return !!value && RIDE_ID_PATTERN.test(value);
}

export interface WaitTimesQuery {
    rideId?: string;
    windowHours?: number;
}

export interface WaitTimesResult {
    data: WaitTimesResponse;
    /** When this snapshot was fetched from the upstream API. */
    fetchedAt: number;
    fromCache: boolean;
}

export class UpstreamError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = "UpstreamError";
    }
}

const cache = new TTLCache<WaitTimesResponse>(LIVE_CACHE_TTL_MS);
const inFlight = new Map<string, Promise<WaitTimesResult>>();

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/** One uncached round-trip to the upstream API (GET, falling back to POST for old service builds). */
export async function fetchUpstream(query: WaitTimesQuery = {}, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<WaitTimesResponse> {
    const url = new URL(`${config.WAIT_TIMES_API_URL}/wait-times`);
    if (query.rideId) url.searchParams.set("ride_id", query.rideId);
    if (query.windowHours) url.searchParams.set("window_hours", String(query.windowHours));

    let response: Response;
    try {
        response = await fetchWithTimeout(url.toString(), {
            method: "GET",
            headers: { "Accept-Encoding": "gzip", "User-Agent": USER_AGENT },
            cache: "no-store",
        }, timeoutMs);

        if (response.status === 405) {
            response = await fetchWithTimeout(url.toString(), {
                method: "POST",
                headers: { "Content-Type": "application/json", "Accept-Encoding": "gzip", "User-Agent": USER_AGENT },
                cache: "no-store",
            }, timeoutMs);
        }
    } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
            throw new UpstreamError("The wait-times service took too long to respond", 504);
        }
        throw new UpstreamError("Unable to reach the wait-times service", 502);
    }

    if (!response.ok) {
        throw new UpstreamError(`The wait-times service returned ${response.status}`, 502);
    }
    return normalizeResponse((await response.json()) as WaitTimesResponse);
}

/** Cached (60 s) read with in-flight de-duplication, so a burst of requests costs one upstream call. */
export function loadWaitTimes(query: WaitTimesQuery = {}, timeoutMs?: number): Promise<WaitTimesResult> {
    const key = `${query.rideId ?? "all"}:${query.windowHours ?? "default"}`;

    const cached = cache.get(key);
    if (cached) return Promise.resolve({ data: cached.data, fetchedAt: cached.timestamp, fromCache: true });

    const pending = inFlight.get(key);
    if (pending) return pending;

    const request = fetchUpstream(query, timeoutMs)
        .then((data) => {
            cache.set(key, data);
            return { data, fetchedAt: Date.now(), fromCache: false };
        })
        .finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
}

/** How long a page render waits on the upstream before handing off to the client. */
const SSR_TIMEOUT_MS = 8_000;

/**
 * Initial data for a page render: the all-rides overview and, for a detail
 * page, that ride's full-day history folded in. Returns null rather than
 * throwing so the page still renders and the client takes over fetching.
 */
export async function getInitialWaitTimes(rideId?: string): Promise<WaitTimesResponse | null> {
    try {
        const [overview, ride] = await Promise.all([
            loadWaitTimes({}, SSR_TIMEOUT_MS),
            rideId && isValidRideId(rideId)
                ? loadWaitTimes({ rideId }, SSR_TIMEOUT_MS).catch(() => null)
                : Promise.resolve(null),
        ]);
        return ride ? mergeWaitTimesData(overview.data, ride.data) : overview.data;
    } catch (error) {
        console.error("Initial wait-times fetch failed:", error instanceof Error ? error.message : error);
        return null;
    }
}
