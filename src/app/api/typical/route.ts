import { NextRequest, NextResponse } from 'next/server';
import { isRateLimited } from '@/lib/rate-limit';
import type { TypicalProfiles } from '@/lib/typical';
import { TYPICAL_WINDOW_DAYS, getAllTypicalProfiles, getTypicalProfile, knownRideIds } from '@/lib/typical-server';
import { UpstreamError, isValidRideId } from '@/lib/wait-times-server';

// A single cold ride can wait on one slow history fetch; the all-rides call
// answers within its own time budget (see typical-server).
export const maxDuration = 60;

// Profiles move slowly, so let the CDN hold them for an hour and serve stale
// for a day while it refreshes in the background.
const CACHE_CONTROL = 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400';

/**
 * GET /api/typical            → usual-wait profiles for every ride
 * GET /api/typical?ride_id=X  → just that ride's profile
 */
export async function GET(request: NextRequest) {
    if (isRateLimited(request)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
    }

    const rideId = new URL(request.url).searchParams.get('ride_id');

    try {
        let profiles: TypicalProfiles;
        let pending = 0;
        if (rideId) {
            if (!isValidRideId(rideId)) {
                return NextResponse.json({ error: 'Invalid ride_id' }, { status: 400 });
            }
            if (!(await knownRideIds()).includes(rideId)) {
                return NextResponse.json({ error: 'Unknown ride' }, { status: 404 });
            }
            profiles = { [rideId]: await getTypicalProfile(rideId) };
        } else {
            ({ profiles, pending } = await getAllTypicalProfiles());
        }

        return NextResponse.json(
            { windowDays: TYPICAL_WINDOW_DAYS, generatedAt: new Date().toISOString(), pending, profiles },
            // A partial answer must not be cached: the client asks again for the rest.
            { status: 200, headers: { 'Cache-Control': pending > 0 ? 'no-store' : CACHE_CONTROL } },
        );
    } catch (error) {
        const status = error instanceof UpstreamError ? error.status : 500;
        console.error('Usual-wait route error:', error instanceof Error ? error.message : error);
        return NextResponse.json({ error: 'Usual-wait data is unavailable right now' }, { status });
    }
}
