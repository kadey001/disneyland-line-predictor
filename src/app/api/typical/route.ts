import { NextRequest, NextResponse, after } from 'next/server';
import { errorResponse, failureResponse, rateLimited } from '@/lib/api-response';
import type { TypicalProfiles } from '@/lib/typical';
import { TYPICAL_WINDOW_DAYS, getAllTypicalProfiles, getTypicalProfile, knownRideIds, typicalBuildsSettled } from '@/lib/typical-server';
import { isValidRideId } from '@/lib/wait-times-server';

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
    const limited = rateLimited(request);
    if (limited) return limited;

    const rideId = new URL(request.url).searchParams.get('ride_id');
    if (rideId && !isValidRideId(rideId)) return errorResponse('Invalid ride_id', 400);

    try {
        let profiles: TypicalProfiles;
        let pending = 0;
        if (rideId) {
            if (!(await knownRideIds()).includes(rideId)) return errorResponse('Unknown ride', 404);
            profiles = { [rideId]: await getTypicalProfile(rideId) };
        } else {
            ({ profiles, pending } = await getAllTypicalProfiles());
        }

        // A serverless host freezes the instance once the response is sent; this
        // keeps it running (up to maxDuration) while profiles are still building.
        after(typicalBuildsSettled);

        return NextResponse.json(
            { windowDays: TYPICAL_WINDOW_DAYS, generatedAt: new Date().toISOString(), pending, profiles },
            // A partial answer must not be cached: the client asks again for the rest.
            { headers: { 'Cache-Control': pending > 0 ? 'no-store' : CACHE_CONTROL } },
        );
    } catch (error) {
        return failureResponse(error, 'Usual-wait data is unavailable right now');
    }
}
