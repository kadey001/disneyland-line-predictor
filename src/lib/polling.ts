/** The collector writes every ~3 minutes; polling at 60 s keeps the page within a cycle of it. */
export const POLL_INTERVAL_MS = 60_000;
const FIRST_RETRY_MS = 15_000;
const MAX_BACKOFF_MS = 5 * 60_000;
/** ±10 %, so tabs that failed together don't all come back together. */
const JITTER = 0.1;

/**
 * How long to wait before the next poll. After a success that is the normal
 * interval; after failures, a quick first retry (most are blips) that doubles
 * up to five minutes. A server's own Retry-After is always respected.
 */
export function nextPollDelay(failures: number, retryAfterMs = 0, random: number = Math.random()): number {
    const base = failures === 0
        ? POLL_INTERVAL_MS
        : Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
    return Math.max(retryAfterMs, Math.round(base * (1 - JITTER + 2 * JITTER * random)));
}
