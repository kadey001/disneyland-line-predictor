import { NextRequest, NextResponse } from 'next/server';
import { errorResponse, failureResponse, rateLimited } from '@/lib/api-response';
import { LIVE_CACHE_TTL_MS, isUnknownRide, isValidRideId, loadWaitTimes, type WaitTimesResult } from '@/lib/wait-times-server';

// The upstream clamps the all-rides window to 7 days; mirror that here so an
// out-of-range value can't mint unbounded cache keys.
const MAX_WINDOW_HOURS = 7 * 24;

/**
 * The CDN and browser may keep a snapshot only for what is left of its 60 s, so
 * the server cache and theirs don't add up. A stale stand-in is held briefly.
 */
function cacheControl(result: WaitTimesResult): string {
    if (result.stale) return 'public, max-age=0, s-maxage=10';
    const seconds = Math.max(1, Math.ceil((result.fetchedAt + LIVE_CACHE_TTL_MS - Date.now()) / 1000));
    return `public, max-age=${seconds}, s-maxage=${seconds}, stale-while-revalidate=30`;
}

/**
 * GET /api/ride-wait-times           → every ride, recent history
 * GET /api/ride-wait-times?ride_id=X → one ride, full-day history
 * Either accepts window_hours (1–168).
 */
export async function GET(request: NextRequest) {
    const limited = rateLimited(request);
    if (limited) return limited;

    const params = new URL(request.url).searchParams;
    const rideId = params.get('ride_id') || undefined;
    const windowParam = params.get('window_hours');

    if (rideId && !isValidRideId(rideId)) return errorResponse('Invalid ride_id', 400);
    let windowHours: number | undefined;
    if (windowParam) {
        windowHours = Number(windowParam);
        if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > MAX_WINDOW_HOURS) {
            return errorResponse(`window_hours must be an integer from 1 to ${MAX_WINDOW_HOURS}`, 400);
        }
    }

    try {
        if (rideId && (await isUnknownRide(rideId))) return errorResponse('Unknown ride', 404);

        const result = await loadWaitTimes({ rideId, windowHours });
        return NextResponse.json({
            ...result.data,
            _cachedAt: new Date(result.fetchedAt).toISOString(),
            _fromCache: result.fromCache,
        }, {
            headers: {
                'Cache-Control': cacheControl(result),
                'X-Data-Source': result.stale ? 'stale-cache' : result.fromCache ? 'memory-cache' : 'api',
            },
        });
    } catch (error) {
        return failureResponse(error, 'Failed to fetch wait times');
    }
}
