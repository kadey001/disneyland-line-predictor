import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site";
import { loadWaitTimes } from "@/lib/wait-times-server";

export const dynamic = "force-dynamic";

const ATLAS_TIMEOUT_MS = 5_000;
const PAGES = ["/", "/wait-times", "/how-it-works"];

/** The fixed pages plus every ride in the atlas; just the fixed pages if that can't be loaded. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const site = getSiteUrl();
    if (!site) return []; // entries must be absolute URLs

    const rides = await loadWaitTimes({}, ATLAS_TIMEOUT_MS).then(
        ({ data }) => data.attractionAtlas.flatMap((park) => park.rides.map((ride) => `/wait-times/${ride.rideId}`)),
        () => [],
    );
    return [...PAGES, ...new Set(rides)].map((path) => ({ url: new URL(path, site).href }));
}
