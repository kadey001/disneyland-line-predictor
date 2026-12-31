import { OG_SIZE, renderOgImage } from "@/lib/og-image";
import { findRideName } from "@/lib/ride-lookup";
import { getInitialWaitTimes } from "@/lib/wait-times-server";

export const alt = "Live wait time on Line Magic";
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

/**
 * Names the ride but shows no wait: link previews are cached for days, so a
 * number here would be presented as live long after it stopped being true.
 */
export default async function RideOpengraphImage({ params }: { params: Promise<{ rideId: string }> }) {
    const { rideId } = await params;
    const name = findRideName(await getInitialWaitTimes(), rideId);
    return renderOgImage({
        title: name ?? "Live wait times",
        tagline: "Live wait, what’s usual, and where the line is heading",
        wordmark: true,
    });
}
