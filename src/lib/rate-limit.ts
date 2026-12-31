/**
 * Lightweight in-memory rate limit (per warm instance) for the public /api
 * routes. On serverless each instance counts separately, so this blunts casual
 * scraping rather than replacing an edge/WAF limiter; what actually protects
 * the upstream is the shared cache and request de-duplication behind it.
 *
 * The limit is generous because guests on park Wi-Fi or a mobile carrier can
 * share one address, and an open page needs only about one request a minute.
 */

const WINDOW_MS = 60 * 1000;
export const MAX_REQUESTS = 120;
export const MAX_BUCKETS = 5000;

const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * The caller's address, taken from a header the client can't forge: Vercel's
 * own header there, otherwise the entry the nearest trusted proxy appended to
 * X-Forwarded-For. The *first* entry is whatever the client chose to send.
 * TRUSTED_PROXY_HOPS (default 1, right for Cloud Run) counts proxies from the end.
 */
export function clientIp(headers: Headers): string {
    if (process.env.VERCEL) {
        const ip = headers.get('x-vercel-forwarded-for') ?? headers.get('x-real-ip');
        if (ip) return ip.split(',')[0].trim();
    }
    const chain = (headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS) || 1);
    return chain[Math.max(0, chain.length - hops)] ?? 'unknown';
}

/** One IPv6 customer holds a whole /64, so those addresses share a bucket. */
export function bucketKey(ip: string): string {
    if (!ip.includes(':') || ip.includes('.')) return ip;
    const [head, tail] = ip.toLowerCase().split('::');
    const groups = head ? head.split(':') : [];
    if (tail !== undefined) {
        const tailGroups = tail ? tail.split(':') : [];
        while (groups.length + tailGroups.length < 8) groups.push('0');
        groups.push(...tailGroups);
    }
    return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** Counts this request; returns the seconds to wait if it is over the limit, else 0. */
export function rateLimitDelay(headers: Headers, now: number = Date.now()): number {
    const key = bucketKey(clientIp(headers));
    const bucket = buckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
        // Delete first so the map stays ordered oldest window → newest.
        buckets.delete(key);
        buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
        if (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value as string);
        return 0;
    }

    bucket.count += 1;
    return bucket.count > MAX_REQUESTS ? Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) : 0;
}

/** Test hook. */
export function resetRateLimitForTests(): void {
    buckets.clear();
}
