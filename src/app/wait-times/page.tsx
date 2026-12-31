import type { Metadata } from "next";
import WaitTimesGrid from "@/components/wait-times-client";
import { getInitialWaitTimes } from "@/lib/wait-times-server";

// Rendered per request: the snapshot comes from a 60 s server cache, so the
// first paint is never older than that (a statically cached page could be).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
    title: "Wait Times",
    description: "Live theme-park wait times for every tracked ride, with what's usual for this hour and where the line is heading.",
};

export default async function WaitTimesPage() {
    const initialData = await getInitialWaitTimes();
    return <WaitTimesGrid initialData={initialData} />;
}
