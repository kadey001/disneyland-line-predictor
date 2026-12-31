import HomeClient from "@/components/home-client";
import { getInitialWaitTimes } from "@/lib/wait-times-server";

export const dynamic = "force-dynamic";

export default async function Home() {
    const initialData = await getInitialWaitTimes();
    return <HomeClient initialData={initialData} />;
}
