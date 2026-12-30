import { useMemo } from "react";
import type { RideHistoryEntry } from "@/lib/types";
import { parkDayHistory } from "@/lib/wait-format";
import { TIME_FILTERS, type TimeFilter } from "@/components/time-filter-selector";

const NONE: RideHistoryEntry[] = [];

/**
 * The slice of a ride's history (sorted oldest→newest) inside the selected
 * chart range. Every range stays within the current park day, so "last 4 hours"
 * just after opening can't reach back into last night.
 */
export function filterHistoryByRange(history: RideHistoryEntry[], timeFilter: TimeFilter, now: Date): RideHistoryEntry[] {
    const today = parkDayHistory(history, now);
    const hours = TIME_FILTERS.find((o) => o.value === timeFilter)?.hours ?? null;
    if (hours === null) return today;
    const cutoff = now.getTime() - hours * 60 * 60 * 1000;
    return today.filter((item) => new Date(item.snapshotTime).getTime() >= cutoff);
}

/** Empty until `now` is known, so the server render and hydration agree. */
export function useFilteredRideHistory(history: RideHistoryEntry[] | undefined, timeFilter: TimeFilter, now: Date | null) {
    return useMemo(
        () => (now ? filterHistoryByRange(history ?? NONE, timeFilter, now) : NONE),
        [history, timeFilter, now],
    );
}
