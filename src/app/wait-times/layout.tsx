import { Suspense } from "react";
// Also here so the loading skeleton is styled before the grid's own code arrives.
import "@/styles/browse.css";
import { GridSkeleton } from "@/components/skeletons";

export default function WaitTimesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    // The grid reads its filters from the URL (useSearchParams), which needs a
    // Suspense boundary above it.
    return <Suspense fallback={<GridSkeleton />}>{children}</Suspense>;
}
