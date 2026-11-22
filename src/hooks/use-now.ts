import { useEffect, useState } from "react";

/**
 * The current time, re-rendering on an interval. Returns null during the
 * server render and hydration so time-dependent text ("updated 3 min ago",
 * staleness) can't mismatch between server and client; it fills in on mount.
 */
export function useNow(intervalMs = 30_000): Date | null {
    const [now, setNow] = useState<Date | null>(null);

    useEffect(() => {
        setNow(new Date());
        const id = setInterval(() => setNow(new Date()), intervalMs);
        return () => clearInterval(id);
    }, [intervalMs]);

    return now;
}
