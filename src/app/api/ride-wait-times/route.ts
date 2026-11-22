import { NextRequest, NextResponse } from 'next/server';
import { isRateLimited } from '@/lib/rate-limit';
import { LIVE_CACHE_TTL_MS, UpstreamError, isValidRideId, loadWaitTimes } from '@/lib/wait-times-server';

// Freshness: the server-side cache (shared with page renders) and the
// CDN/browser Cache-Control max-age both use the same 60 s window.
const CACHE_MAX_AGE_S = LIVE_CACHE_TTL_MS / 1000;

// The upstream clamps the all-rides window to 7 days; mirror that here so an
// out-of-range value can't mint unbounded cache keys.
const MAX_WINDOW_HOURS = 7 * 24;

export async function GET(request: NextRequest) {
    if (isRateLimited(request)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
    }

    const params = new URL(request.url).searchParams;
    const rideIdParam = params.get('ride_id');
    const windowParam = params.get('window_hours');

    if (rideIdParam && !isValidRideId(rideIdParam)) {
        return NextResponse.json({ error: 'Invalid ride_id' }, { status: 400 });
    }
    let windowHours: number | undefined;
    if (windowParam) {
        windowHours = Number(windowParam);
        if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > MAX_WINDOW_HOURS) {
            return NextResponse.json({ error: `window_hours must be an integer from 1 to ${MAX_WINDOW_HOURS}` }, { status: 400 });
        }
    }

    try {
        const result = await loadWaitTimes({ rideId: rideIdParam ?? undefined, windowHours });
        return NextResponse.json({
            ...result.data,
            _cachedAt: new Date(result.fetchedAt).toISOString(),
            _fromCache: result.fromCache,
        }, {
            status: 200,
            headers: {
                'Cache-Control': `public, max-age=${CACHE_MAX_AGE_S}, s-maxage=${CACHE_MAX_AGE_S}, stale-while-revalidate=30`,
                'X-Data-Source': result.fromCache ? 'memory-cache' : 'api',
            },
        });
    } catch (error) {
        const status = error instanceof UpstreamError ? error.status : 500;
        const message = error instanceof UpstreamError ? error.message : 'Failed to fetch wait times';
        console.error('Wait-times proxy error:', error instanceof Error ? error.message : error);
        return NextResponse.json({ error: message, timestamp: new Date().toISOString() }, { status });
    }
}
