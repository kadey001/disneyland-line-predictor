import { useMemo } from "react";
import type { RideHistoryEntry } from "@/lib/types";
import { parkDayHistory } from "@/lib/wait-format";
import { TIME_FILTERS, type TimeFilter } from "@/components/time-filter-selector";

/**
 * The slice of a ride's history (sorted oldest→newest) inside the selected
 * chart range: the last N hours back from `now`, or the whole park day so far.
 */
export function filterHistoryByRange(history: RideHistoryEntry[], timeFilter: TimeFilter, now: Date): RideHistoryEntry[] {
    const hours = TIME_FILTERS.find((o) => o.value === timeFilter)?.hours ?? null;
    if (hours === null) return parkDayHistory(history, now);
    const cutoff = now.getTime() - hours * 60 * 60 * 1000;
    return history.filter((item) => new Date(item.snapshotTime).getTime() >= cutoff);
}

export function useFilteredRideHistory(history: RideHistoryEntry[] | undefined, timeFilter: TimeFilter, now: Date | null) {
    return useMemo(
        () => filterHistoryByRange(history ?? [], timeFilter, now ?? new Date()),
        [history, timeFilter, now],
    );
}
