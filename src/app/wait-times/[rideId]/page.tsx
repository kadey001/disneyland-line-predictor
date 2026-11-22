import type { Metadata } from "next";
import { notFound } from "next/navigation";
import RideDetailClient from "@/components/ride-detail-client";
import { getInitialWaitTimes, isValidRideId } from "@/lib/wait-times-server";

export const dynamic = "force-dynamic";

interface RideDetailPageProps {
    params: Promise<{ rideId: string }>;
}

function findRideName(data: Awaited<ReturnType<typeof getInitialWaitTimes>>, rideId: string): string | null {
    for (const park of data?.attractionAtlas ?? []) {
        const ride = park.rides.find((r) => r.rideId === rideId);
        if (ride) return ride.rideName;
    }
    return null;
}

export async function generateMetadata({ params }: RideDetailPageProps): Promise<Metadata> {
    const { rideId } = await params;
    if (!isValidRideId(rideId)) return { title: "Attraction not found" };
    // Shares the page render's cached snapshot, so this costs no extra upstream call.
    const name = findRideName(await getInitialWaitTimes(rideId), rideId);
    if (!name) return { title: "Attraction" };
    return {
        title: name,
        description: `Live wait time for ${name}, how it compares with a usual day, and where the line is heading.`,
    };
}

export default async function RideDetailPage({ params }: RideDetailPageProps) {
    const { rideId } = await params;
    if (!isValidRideId(rideId)) notFound();

    const initialData = await getInitialWaitTimes(rideId);
    // Only a definite "not in the atlas" is a 404; if the data couldn't be
    // loaded at all, the client retries rather than claiming the ride is gone.
    if (initialData && !findRideName(initialData, rideId)) notFound();

    return <RideDetailClient rideId={rideId} initialData={initialData} />;
}
