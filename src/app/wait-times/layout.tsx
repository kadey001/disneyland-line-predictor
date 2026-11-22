import { Suspense } from "react";
import { GridSkeleton } from "@/components/skeletons";

export default function WaitTimesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    // The grid reads its filters from the URL (useSearchParams), which needs a
    // Suspense boundary above it.
    return <Suspense fallback={<GridSkeleton />}>{children}</Suspense>;
}
