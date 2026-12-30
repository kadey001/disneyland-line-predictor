import type { Metadata } from "next";
import { notFound } from "next/navigation";
import RideDetailClient from "@/components/ride-detail-client";
import { findRideName } from "@/lib/ride-lookup";
import { getSiteUrl, jsonLd } from "@/lib/site";
import { getInitialWaitTimes, isValidRideId } from "@/lib/wait-times-server";

export const dynamic = "force-dynamic";

interface RideDetailPageProps {
    params: Promise<{ rideId: string }>;
}

export async function generateMetadata({ params }: RideDetailPageProps): Promise<Metadata> {
    const { rideId } = await params;
    if (!isValidRideId(rideId)) return { title: "Attraction not found" };
    // Shares the page render's cached snapshot, so this costs no extra upstream call.
    const name = findRideName(await getInitialWaitTimes(rideId), rideId);
    if (!name) return { title: "Attraction" };
    return {
        title: `${name} Wait Time`,
        description: `Live wait time for ${name}, how it compares with a usual day, and where the line is heading.`,
    };
}

/** Home › Wait Times › this ride, for search results. Needs absolute URLs, so only with a known site address. */
function breadcrumbJsonLd(rideId: string, name: string | null): string | null {
    const site = getSiteUrl();
    if (!site || !name) return null;
    const trail = [["Home", "/"], ["Wait Times", "/wait-times"], [name, `/wait-times/${rideId}`]];
    return jsonLd({
        "@type": "BreadcrumbList",
        itemListElement: trail.map(([label, path], i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: label,
            item: new URL(path, site).href,
        })),
    });
}

export default async function RideDetailPage({ params }: RideDetailPageProps) {
    const { rideId } = await params;
    if (!isValidRideId(rideId)) notFound();

    const initialData = await getInitialWaitTimes(rideId);
    // Only a definite "not in the atlas" is a 404; if the data couldn't be
    // loaded at all, the client retries rather than claiming the ride is gone.
    if (initialData && !findRideName(initialData, rideId)) notFound();

    const breadcrumbs = breadcrumbJsonLd(rideId, findRideName(initialData, rideId));

    return (
        <>
            {breadcrumbs && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbs }} />}
            <RideDetailClient rideId={rideId} initialData={initialData} />
        </>
    );
}
