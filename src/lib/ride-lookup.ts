import type { WaitTimesResponse } from "./types";

/** The ride's display name from the atlas, or null if it isn't listed (or nothing loaded). */
export function findRideName(data: WaitTimesResponse | null, rideId: string): string | null {
    for (const park of data?.attractionAtlas ?? []) {
        const ride = park.rides.find((r) => r.rideId === rideId);
        if (ride) return ride.rideName;
    }
    return null;
}
