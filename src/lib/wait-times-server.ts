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
/**
 * When the upstream is failing or slow, the last good snapshot may stand in for
 * this long. It stays honest: every reading carries its own `lastUpdated`, and
 * the UI says "data delayed" once those are old.
 */
export const STALE_GRACE_MS = 15 * 60 * 1000;
/** After an upstream failure, serve a stale snapshot at once instead of making each visitor wait. */
const FAILURE_COOLDOWN_MS = 15 * 1000;
/** Normal use is one overview plus one entry per ride; the cap bounds odd window_hours values. */
const MAX_CACHE_ENTRIES = 60;

const UPSTREAM_TIMEOUT_MS = 25_000;
const RETRY_DELAY_MS = 400;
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
    /** True when the upstream couldn't be reached and this is the last good snapshot. */
    stale?: boolean;
}

export class UpstreamError extends Error {
    constructor(message: string, readonly status: number, readonly retryable = false) {
        super(message);
        this.name = "UpstreamError";
    }
}

/** `instanceof` isn't reliable here: a joined request may come from another bundle's copy of the class. */
export function isUpstreamError(error: unknown): error is UpstreamError {
    return error instanceof Error && error.name === "UpstreamError";
}

interface SharedState {
    cache: TTLCache<WaitTimesResponse>;
    inFlight: Map<string, Promise<WaitTimesResult>>;
    failedAt: number;
    /** Ride ids in the latest overview's atlas; empty until one has loaded. */
    atlasRideIds: Set<string>;
}

// Next bundles pages and API routes separately, each with its own copy of this
// module. Keeping the state on globalThis is what makes them share one cache.
const globals = globalThis as { __lineMagicWaitTimes?: SharedState };
const state: SharedState = (globals.__lineMagicWaitTimes ??= {
    cache: new TTLCache<WaitTimesResponse>(LIVE_CACHE_TTL_MS, {
        graceMs: STALE_GRACE_MS,
        maxEntries: MAX_CACHE_ENTRIES,
    }),
    inFlight: new Map(),
    failedAt: -Infinity,
    atlasRideIds: new Set(),
});
const { cache, inFlight } = state;

function timeoutError(): UpstreamError {
    return new UpstreamError("The wait-times service took too long to respond", 504);
}

async function requestOnce(url: string, signal: AbortSignal): Promise<WaitTimesResponse> {
    let response: Response;
    try {
        response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, cache: "no-store", signal });
    } catch {
        throw new UpstreamError("Unable to reach the wait-times service", 502, true);
    }
    if (!response.ok) {
        // 502/503 are what Cloud Run answers while an instance is starting.
        const retryable = response.status === 502 || response.status === 503;
        throw new UpstreamError(`The wait-times service returned ${response.status}`, 502, retryable);
    }
    let body: unknown;
    try {
        body = await response.json();
    } catch {
        throw new UpstreamError("The wait-times service sent an unreadable response", 502, true);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new UpstreamError("The wait-times service sent an unexpected response", 502);
    }
    return normalizeResponse(body as WaitTimesResponse);
}

/**
 * One uncached read from the upstream API, retried once if the connection
 * drops or the service is still starting. `timeoutMs` bounds the whole call:
 * both attempts, and reading the body.
 */
export async function fetchUpstream(query: WaitTimesQuery = {}, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<WaitTimesResponse> {
    const url = new URL(`${config.WAIT_TIMES_API_URL}/wait-times`);
    if (query.rideId) url.searchParams.set("ride_id", query.rideId);
    if (query.windowHours) url.searchParams.set("window_hours", String(query.windowHours));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        try {
            return await requestOnce(url.toString(), controller.signal);
        } catch (error) {
            if (controller.signal.aborted || !(error instanceof UpstreamError && error.retryable)) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        return await requestOnce(url.toString(), controller.signal);
    } catch (error) {
        throw controller.signal.aborted ? timeoutError() : error;
    } finally {
        clearTimeout(timer);
    }
}

/** Starts (or joins) the one upstream request for a cache key. */
function requestFresh(key: string, query: WaitTimesQuery): Promise<WaitTimesResult> {
    const pending = inFlight.get(key);
    if (pending) return pending;

    const request = fetchUpstream(query)
        .then((data) => {
            state.failedAt = -Infinity;
            if (key === "all:default" && data.attractionAtlas.length > 0) {
                state.atlasRideIds = new Set(data.attractionAtlas.flatMap((park) => park.rides.map((r) => r.rideId)));
            }
            return { data, fetchedAt: cache.set(key, data).timestamp, fromCache: false };
        })
        .catch((error) => {
            state.failedAt = Date.now();
            throw error;
        })
        .finally(() => inFlight.delete(key));
    // Callers may stop waiting before this settles; a late failure is not unhandled.
    request.catch(() => {});
    inFlight.set(key, request);
    return request;
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(timeoutError()), ms);
        promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

/**
 * Cached (60 s) read with in-flight de-duplication, so a burst of requests
 * costs one upstream call. `maxWaitMs` limits only how long this caller waits;
 * the shared request keeps going for everyone else. If the upstream fails, the
 * last good snapshot (up to STALE_GRACE_MS past its TTL) is returned instead.
 */
export async function loadWaitTimes(query: WaitTimesQuery = {}, maxWaitMs?: number): Promise<WaitTimesResult> {
    const key = `${query.rideId ?? "all"}:${query.windowHours ?? "default"}`;

    const cached = cache.get(key);
    if (cached) return { data: cached.data, fetchedAt: cached.timestamp, fromCache: true };

    const lastGood = (): WaitTimesResult | null => {
        const entry = cache.getStale(key);
        return entry ? { data: entry.data, fetchedAt: entry.timestamp, fromCache: true, stale: true } : null;
    };

    if (Date.now() - state.failedAt < FAILURE_COOLDOWN_MS) {
        const stale = lastGood();
        if (stale) return stale;
    }

    const request = requestFresh(key, query);
    try {
        return await (maxWaitMs === undefined ? request : withDeadline(request, maxWaitMs));
    } catch (error) {
        const stale = lastGood();
        if (!stale) throw error;
        console.warn("Serving the last good wait-times snapshot:", error instanceof Error ? error.message : error);
        return stale;
    }
}

/**
 * True only when the atlas is loaded and doesn't list this ride, so made-up
 * ids can't each cost an upstream query. "Don't know" is false.
 */
export async function isUnknownRide(rideId: string): Promise<boolean> {
    if (state.atlasRideIds.has(rideId)) return false;
    try {
        await loadWaitTimes();
    } catch {
        return false;
    }
    return state.atlasRideIds.size > 0 && !state.atlasRideIds.has(rideId);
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
        const wantsRide = isValidRideId(rideId) && (state.atlasRideIds.size === 0 || state.atlasRideIds.has(rideId));
        const [overview, ride] = await Promise.all([
            loadWaitTimes({}, SSR_TIMEOUT_MS),
            wantsRide ? loadWaitTimes({ rideId }, SSR_TIMEOUT_MS).catch(() => null) : null,
        ]);
        return ride ? mergeWaitTimesData(overview.data, ride.data) : overview.data;
    } catch (error) {
        console.error("Initial wait-times fetch failed:", error instanceof Error ? error.message : error);
        return null;
    }
}
