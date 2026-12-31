export interface CacheEntry<T> {
    data: T;
    timestamp: number;
    expiresAt: number;
}

export interface TTLCacheOptions {
    /** How long past expiry an entry stays readable through `getStale`. */
    graceMs?: number;
    /** Oldest-written entries are evicted beyond this many. */
    maxEntries?: number;
}

const SWEEP_INTERVAL_MS = 60 * 1000;

/** In-memory cache with a fixed TTL, a size cap and an optional stale-grace period. */
export class TTLCache<T> {
    private readonly entries = new Map<string, CacheEntry<T>>();
    private readonly graceMs: number;
    private readonly maxEntries: number;
    private sweepTimer: ReturnType<typeof setInterval> | null;

    constructor(private readonly ttlMs: number, { graceMs = 0, maxEntries = 500 }: TTLCacheOptions = {}) {
        this.graceMs = graceMs;
        this.maxEntries = maxEntries;
        this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
        // Never keep the process alive just to sweep (setInterval is a number in the DOM lib).
        (this.sweepTimer as { unref?: () => void }).unref?.();
    }

    private sweep(): void {
        const now = Date.now();
        for (const [key, entry] of this.entries) {
            if (now > entry.expiresAt + this.graceMs) this.entries.delete(key);
        }
    }

    /** The entry, if it is still within its TTL. */
    get(key: string): CacheEntry<T> | undefined {
        const entry = this.getStale(key);
        return entry && Date.now() <= entry.expiresAt ? entry : undefined;
    }

    /** The entry even if expired, as long as it is within the grace period. */
    getStale(key: string): CacheEntry<T> | undefined {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (Date.now() > entry.expiresAt + this.graceMs) {
            this.entries.delete(key);
            return undefined;
        }
        return entry;
    }

    set(key: string, data: T): CacheEntry<T> {
        const now = Date.now();
        const entry = { data, timestamp: now, expiresAt: now + this.ttlMs };
        // Re-inserting moves the key to the end, so the first key is the oldest write.
        this.entries.delete(key);
        this.entries.set(key, entry);
        if (this.entries.size > this.maxEntries) {
            this.entries.delete(this.entries.keys().next().value as string);
        }
        return entry;
    }

    clear(): void {
        this.entries.clear();
    }

    size(): number {
        return this.entries.size;
    }

    destroy(): void {
        if (this.sweepTimer) clearInterval(this.sweepTimer);
        this.sweepTimer = null;
        this.entries.clear();
    }
}
