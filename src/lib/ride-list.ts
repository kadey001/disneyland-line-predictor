import type { WaitTimesResponse, RideHistoryEntry } from "./types";
import { getParkHue, getParkLabel } from "./parks";
import { isOperating } from "./wait-format";

/** A live reading older than this is no longer presented as "right now". */
export const STALE_AFTER_MS = 20 * 60 * 1000;

/**
 * Flattened, render-ready view of a single ride: atlas identity merged with its
 * live status/wait and recent history. Shared by the home picks, the overview
 * grid, and the detail screen so the merge logic lives in one place.
 */
export interface RideVM {
    id: string;
    name: string;
    parkName: string;
    parkLabel: string;
    hue: string;
    status: string;
    /** Operating, and the reading is fresh enough to trust. */
    isOpen: boolean;
    waitTime: number | null;
    // Latest crowdsourced measured wait (rollup P50, minutes); null until crowd data exists.
    measuredWait: number | null;
    /** ISO time of the live reading, when there is one. */
    lastUpdated: string | null;
    /** The live reading is older than STALE_AFTER_MS (collector outage or feed stall). */
    isStale: boolean;
    history: RideHistoryEntry[];
}

/**
 * Merges attractionAtlas (identity, grouped by park) with liveWaitTime (status +
 * wait) and groupedRidesHistory (recent samples) into a flat RideVM[].
 *
 * `now` drives the staleness check. Pass null when the current time isn't known
 * yet (server render / hydration): nothing is marked stale until it is.
 */
export function buildRideList(data: WaitTimesResponse | null | undefined, now: Date | null = null): RideVM[] {
    if (!data) return [];
    const liveById = new Map(data.liveWaitTime?.map((l) => [l.rideId, l]) ?? []);
    const history = data.groupedRidesHistory ?? {};

    const rides: RideVM[] = [];
    for (const park of data.attractionAtlas ?? []) {
        for (const ride of park.rides) {
            const live = liveById.get(ride.rideId);
            const status = live?.status ?? "UNKNOWN";
            const updatedMs = live?.lastUpdated ? new Date(live.lastUpdated).getTime() : NaN;
            const isStale = !!now && !isNaN(updatedMs) && now.getTime() - updatedMs > STALE_AFTER_MS;
            rides.push({
                id: ride.rideId,
                name: ride.rideName,
                parkName: park.parkName,
                parkLabel: getParkLabel(park.parkName),
                hue: getParkHue(park.parkName),
                status,
                isOpen: isOperating(status) && !isStale,
                // ?? (not ||) so a 0-minute walk-on stays 0 rather than becoming null.
                waitTime: live?.waitTime ?? null,
                measuredWait: live?.measuredWait ?? null,
                lastUpdated: live?.lastUpdated ?? null,
                isStale,
                history: history[ride.rideId] ?? [],
            });
        }
    }
    return rides;
}

/** Rides with a live, trustworthy posted wait. */
function ridesWithWait(rides: RideVM[]): RideVM[] {
    return rides.filter((r) => r.isOpen && r.waitTime !== null);
}

/** Park-level summary used by the home status bar. */
export interface ParkSummary {
    total: number;
    openCount: number;
    downCount: number;
    avgWait: number;
    busiest: string;
    busiestId: string | null;
    busiestWait: number | null;
}

export function summarize(rides: RideVM[]): ParkSummary {
    const openWithWait = ridesWithWait(rides);
    const openCount = openWithWait.length;
    const avgWait = openCount
        ? Math.round(openWithWait.reduce((s, r) => s + (r.waitTime as number), 0) / openCount)
        : 0;
    const busiest = openWithWait.reduce<RideVM | null>(
        (max, r) => (!max || (r.waitTime as number) > (max.waitTime as number) ? r : max),
        null,
    );
    return {
        total: rides.length,
        openCount,
        downCount: rides.filter((r) => r.status === "DOWN" && !r.isStale).length,
        avgWait,
        busiest: busiest?.name ?? "—",
        busiestId: busiest?.id ?? null,
        busiestWait: busiest?.waitTime ?? null,
    };
}

/** Top-N shortest open waits, for the home "Shortest waits right now" card. */
export function shortestPicks(rides: RideVM[], n = 3): RideVM[] {
    return ridesWithWait(rides)
        .sort((a, b) => (a.waitTime as number) - (b.waitTime as number))
        .slice(0, n);
}

export interface Freshness {
    /** Newest live reading across all rides, or null when there are none. */
    latest: Date | null;
    /** Every live reading is stale: the feed itself is behind, not one ride. */
    feedDelayed: boolean;
}

/** How fresh the feed is as a whole — drives the "updated … ago" label and the delay banner. */
export function feedFreshness(rides: RideVM[]): Freshness {
    let latestMs = NaN;
    for (const r of rides) {
        if (!r.lastUpdated) continue;
        const t = new Date(r.lastUpdated).getTime();
        if (!isNaN(t) && (isNaN(latestMs) || t > latestMs)) latestMs = t;
    }
    const withReading = rides.filter((r) => r.lastUpdated);
    return {
        latest: isNaN(latestMs) ? null : new Date(latestMs),
        feedDelayed: withReading.length > 0 && withReading.every((r) => r.isStale),
    };
}
