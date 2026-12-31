"use client";

import "@/styles/browse.css";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import { buildRideList, feedFreshness, summarize } from "@/lib/ride-list";
import {
    SORT_OPTIONS,
    effectiveSort,
    headingOf,
    isParkClosed,
    matchesQuery,
    sortRides,
    usualNow,
    usualOpening,
    type Heading,
    type UsualOpening,
} from "@/lib/browse";
import { pacificDayPart } from "@/lib/pacific-time";
import { patternForecast, rideAdvice, typicalAt, usualVerdict, type RideAdvice, type UsualVerdict } from "@/lib/typical";
import type { WaitTimesResponse } from "@/lib/types";
import { useLocalValue } from "@/lib/local-store";
import { useBrowseFilters } from "@/hooks/use-browse-filters";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfiles } from "@/hooks/use-typical";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import BrowseControls, { type BrowseView } from "@/components/browse-controls";
import RideCard, { RideCardSkeleton } from "@/components/ride-card";
import { LiveStatus, Notice } from "@/components/bits";

const HEADINGS = {
    morning: "This Morning at the Park",
    afternoon: "This Afternoon at the Park",
    evening: "This Evening at the Park",
    night: "Tonight at the Park",
} as const;

/** Must match the breakpoint in browse.css where "auto" turns into cards. */
const CARDS_QUERY = "(min-width: 700px)";

function subscribeToWidth(notify: () => void) {
    const query = window.matchMedia(CARDS_QUERY);
    query.addEventListener("change", notify);
    return () => query.removeEventListener("change", notify);
}

/** Keeps --br-header equal to the sticky site header's height, so the control bar parks right under it. */
function useHeaderOffset(target: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const header = document.querySelector<HTMLElement>("header");
        if (!header) return;
        const observer = new ResizeObserver(() => {
            const pinned = ["sticky", "fixed"].includes(getComputedStyle(header).position);
            target.current?.style.setProperty("--br-header", `${pinned ? header.offsetHeight : 0}px`);
        });
        observer.observe(header);
        return () => observer.disconnect();
    }, [target]);
}

/** What the list knows about each ride beyond its live reading, keyed by ride id. */
interface RideContext {
    verdicts: Map<string, UsualVerdict>;
    outlooks: Map<string, RideAdvice>;
    headings: Map<string, Heading>;
    openings: Map<string, UsualOpening>;
    usualWaits: Map<string, number>;
}

interface WaitTimesGridProps {
    initialData: WaitTimesResponse | null;
}

export default function WaitTimesGrid({ initialData }: WaitTimesGridProps) {
    const { data, error, isLoading, isRefreshing, refresh } = useWaitTimesData({ initialData });
    const now = useNow();
    const profiles = useTypicalProfiles();
    // The profiles object is filled in place, so its identity can't signal new arrivals.
    const profileCount = Object.keys(profiles).length;
    const { favs, isFav, toggleFav } = useFavorites();
    const filters = useBrowseFilters();
    const { search, park, savedOnly, openOnly, clearFilters, setSavedOnly } = filters;

    const [view, setView] = useLocalValue<BrowseView>("lineMagic.view", "auto");
    const isWide = useSyncExternalStore<boolean | null>(subscribeToWidth, () => window.matchMedia(CARDS_QUERY).matches, () => null);
    const shownView = view !== "auto" ? view : isWide === null ? null : isWide ? "cards" : "list";

    const sectionRef = useRef<HTMLElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    useHeaderOffset(sectionRef);

    const rides = useMemo(() => buildRideList(data, now), [data, now]);
    const summary = useMemo(() => summarize(rides), [rides]);
    const freshness = useMemo(() => feedFreshness(rides, now), [rides, now]);
    const resting = isParkClosed(rides, freshness.feedDelayed);

    const context = useMemo(() => {
        const ctx: RideContext = { verdicts: new Map(), outlooks: new Map(), headings: new Map(), openings: new Map(), usualWaits: new Map() };
        if (!now || profileCount === 0) return ctx;
        for (const r of rides) {
            const profile = profiles[r.id];
            if (r.isOpen) {
                const verdict = usualVerdict(r.waitTime, typicalAt(profile, now));
                if (verdict) ctx.verdicts.set(r.id, verdict);
                const points = patternForecast(profile, now, r.waitTime, { recent: r.history });
                const advice = rideAdvice(points, r.waitTime);
                if (advice) ctx.outlooks.set(r.id, advice);
                const heading = headingOf(points, r.waitTime);
                if (heading) ctx.headings.set(r.id, heading);
            } else {
                const opening = usualOpening(profile, now);
                if (opening) ctx.openings.set(r.id, opening);
                const usual = usualNow(profile, now);
                if (usual !== null) ctx.usualWaits.set(r.id, usual);
            }
        }
        return ctx;
    }, [rides, profiles, profileCount, now]);

    const sort = effectiveSort(filters.sort, resting);
    const sorted = useMemo(() => sortRides(rides, sort, { ...context, resting }), [rides, sort, context, resting]);
    const filtered = useMemo(
        () => sorted.filter((r) =>
            (!park || r.parkName === park.name)
            && (!savedOnly || favs[r.id])
            && (!openOnly || r.isOpen)
            && matchesQuery(r, search)),
        [sorted, park, savedOnly, openOnly, favs, search],
    );
    const openCount = useMemo(() => rides.filter((r) => r.isOpen).length, [rides]);
    const savedCount = useMemo(() => rides.filter((r) => favs[r.id]).length, [rides, favs]);

    // Reordering from deep in the list should show the new top of it, not
    // whatever landed under the thumb. The URL change commits in a transition, so
    // wait for the list itself to change.
    const jumpToTop = useRef(false);
    const requestTop = useCallback(() => { jumpToTop.current = true; }, []);
    useEffect(() => {
        if (!jumpToTop.current) return;
        jumpToTop.current = false;
        const list = listRef.current;
        const bar = sectionRef.current?.querySelector(".br-tools");
        if (!list || !bar) return;
        const hidden = bar.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
        if (hidden > 0) window.scrollBy({ top: -hidden, behavior: "instant" });
    }, [sort, park, savedOnly, openOnly, view]);

    const heading = HEADINGS[pacificDayPart(now ?? new Date())];

    if (!data) {
        return (
            <section className="br" ref={sectionRef} aria-busy={isLoading}>
                <div className="br-head">
                    <h1 className="font-serif br-title" suppressHydrationWarning>{heading}</h1>
                </div>
                {error && !isLoading ? (
                    <Notice
                        title="Wait times are unavailable"
                        action={
                            <button type="button" className="lm-btn lm-btn-gold" onClick={() => refresh()} disabled={isRefreshing}>
                                {isRefreshing ? "Trying…" : "Try again"}
                            </button>
                        }
                    >
                        {error} This page keeps trying every minute.
                    </Notice>
                ) : (
                    <div className="br-grid" data-view={view}>
                        {Array.from({ length: 12 }, (_, i) => <RideCardSkeleton key={i} />)}
                    </div>
                )}
            </section>
        );
    }

    const query = search.trim();
    const narrowedTo = [savedOnly && "you saved", openOnly && "open now", park && `in ${park.label}`].filter(Boolean).join(", ");
    const count = `${filtered.length} of ${rides.length} rides`;
    const announce = SORT_OPTIONS.find((o) => o.key === sort)?.announce;

    let subline: string;
    if (summary.openCount > 0) {
        subline = `${openCount} of ${summary.total} rides open · average wait ${summary.avgWait} min`;
    } else if (freshness.feedDelayed) {
        subline = "Waiting on fresh numbers from the park.";
    } else if (resting) {
        subline = context.openings.size > 0
            ? "Closed for now. These are the waits each ride usually posts when it opens."
            : "Closed for now. Open any ride to see how its day usually goes.";
    } else {
        subline = "No ride is posting a wait right now.";
    }

    let hint: string | null = null;
    if (sort === "usual" || sort === "soon") {
        if (context.verdicts.size === 0 && summary.openCount > 0) hint = "Working out what’s usual for this hour from the last four weeks…";
        else if (sort === "usual") hint = "Shortest compared with what each ride usually posts at this hour.";
        else hint = "Ordered by the forecast for an hour from now. The lines at the top are the ones to beat.";
    }

    return (
        <section className="br" ref={sectionRef}>
            <div className="br-head">
                <div style={{ minWidth: 0 }}>
                    <h1 className="font-serif br-title" suppressHydrationWarning>{heading}</h1>
                    <p className="br-sub">{subline}</p>
                </div>
                <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
            </div>

            <BrowseControls
                filters={filters}
                sort={sort}
                resting={resting}
                shownView={shownView}
                onViewChange={setView}
                savedCount={savedCount}
                openCount={openCount}
                onChange={requestTop}
            />

            <p className="sr-only" role="status">{`${count}, ${announce}`}</p>

            <div ref={listRef}>
                <div className="br-hints">
                    {hint && <p>{hint}</p>}
                    {(savedOnly || openOnly || query) && filtered.length > 0 && (
                        <span>
                            {count}
                            <button type="button" className="br-link" onClick={clearFilters}>Show all</button>
                        </span>
                    )}
                </div>

                {filtered.length > 0 ? (
                    <ul className="br-grid" data-view={view} role="list">
                        {filtered.map((ride) => (
                            <li key={ride.id}>
                                <RideCard
                                    ride={ride}
                                    isFav={isFav(ride.id)}
                                    onToggleFav={toggleFav}
                                    showPark={!park}
                                    verdict={context.verdicts.get(ride.id) ?? null}
                                    outlook={context.outlooks.get(ride.id) ?? null}
                                    heading={sort === "soon" ? context.headings.get(ride.id) ?? null : null}
                                    usualWait={context.usualWaits.get(ride.id) ?? null}
                                    opening={context.openings.get(ride.id) ?? null}
                                    resting={resting}
                                />
                            </li>
                        ))}
                    </ul>
                ) : savedOnly && savedCount === 0 ? (
                    <Notice
                        title="No saved rides yet"
                        action={<button type="button" className="lm-btn" onClick={() => setSavedOnly(false)}>Browse all rides</button>}
                    >
                        Tap the heart on any ride to keep it here, so your must-dos are one tap away.
                    </Notice>
                ) : (
                    <Notice
                        title={query ? `No rides match “${query}”` : "No rides match"}
                        action={<button type="button" className="lm-btn" onClick={clearFilters}>Show all rides</button>}
                    >
                        {narrowedTo ? `Only looking at rides ${narrowedTo}.` : "Check the spelling, or try part of the name."}
                    </Notice>
                )}
            </div>
        </section>
    );
}
