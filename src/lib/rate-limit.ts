/**
 * Lightweight in-memory rate limit (per warm instance) for the public /api
 * routes. Not a substitute for an edge/WAF limiter, but enough to blunt casual
 * scraping of what is otherwise an open proxy. Fixed window per client IP.
 */

const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 60;
const MAX_BUCKETS = 5000;

const buckets = new Map<string, { count: number; resetAt: number }>();

function clientIp(request: Request): string {
    return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export function isRateLimited(request: Request, now: number = Date.now()): boolean {
    const ip = clientIp(request);
    const bucket = buckets.get(ip);

    if (!bucket || now > bucket.resetAt) {
        buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
        // Opportunistically prune expired buckets so the map can't grow forever.
        if (buckets.size > MAX_BUCKETS) {
            for (const [key, value] of buckets) {
                if (now > value.resetAt) buckets.delete(key);
            }
        }
        return false;
    }

    bucket.count += 1;
    return bucket.count > MAX_REQUESTS;
}
