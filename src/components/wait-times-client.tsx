"use client";

import { useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { buildRideList, feedFreshness, summarize, type RideVM } from "@/lib/ride-list";
import { PARKS } from "@/lib/parks";
import { pacificDayPart } from "@/lib/pacific-time";
import { rideOutlook, typicalAt, usualVerdict, type RideAdvice, type UsualVerdict } from "@/lib/typical";
import type { WaitTimesResponse } from "@/lib/types";
import { useLocalValue } from "@/lib/local-store";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfiles } from "@/hooks/use-typical";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import RideCard, { RideCardSkeleton } from "@/components/ride-card";
import { HeartIcon, LiveStatus, Notice } from "@/components/bits";

type SortKey = "short" | "long" | "usual" | "az";

const SORTS: { key: SortKey; label: string; title: string }[] = [
    { key: "short", label: "Shortest", title: "Shortest wait first" },
    { key: "long", label: "Longest", title: "Longest wait first" },
    { key: "usual", label: "Vs. usual", title: "Furthest below its usual wait first" },
    { key: "az", label: "A–Z", title: "Alphabetical" },
];

const isSortKey = (v: string | null): v is SortKey => SORTS.some((s) => s.key === v);

const HEADINGS = {
    morning: "This Morning at the Park",
    afternoon: "This Afternoon at the Park",
    evening: "This Evening at the Park",
    night: "Tonight at the Park",
} as const;

const GRID: React.CSSProperties = {
    display: "grid",
    gap: "clamp(12px,1.6vw,17px)",
    gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,272px),1fr))",
};

const SECTION: React.CSSProperties = {
    width: "min(1180px,100%)",
    margin: "0 auto",
    padding: "clamp(22px,3.4vh,38px) clamp(16px,3vw,30px) clamp(60px,8vh,90px)",
};

interface WaitTimesGridProps {
    initialData: WaitTimesResponse | null;
}

export default function WaitTimesGrid({ initialData }: WaitTimesGridProps) {
    const { data, error, isLoading, isRefreshing, refresh } = useWaitTimesData({ initialData });
    const now = useNow();
    const profiles = useTypicalProfiles();
    const { favs, isFav, toggleFav, count: favCount } = useFavorites();

    // Filters live in the URL so they survive opening a ride and coming back,
    // and a filtered view can be shared. Sort order is also remembered.
    const searchParams = useSearchParams();
    const [savedSort, setSavedSort] = useLocalValue<SortKey>("lineMagic.sort", "short");
    const q = searchParams.get("q") ?? "";
    const urlSort = searchParams.get("sort");
    const sort: SortKey = isSortKey(urlSort) ? urlSort : savedSort;
    const park = PARKS.find((p) => p.slug === searchParams.get("park")) ?? null;
    const savedOnly = searchParams.get("show") === "saved";
    const openOnly = searchParams.get("open") === "1";

    const setParam = useCallback((key: string, value: string | null) => {
        const params = new URLSearchParams(window.location.search);
        if (value === null || value === "") params.delete(key);
        else params.set(key, value);
        const query = params.toString();
        window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
    }, []);

    const rides = useMemo(() => buildRideList(data, now), [data, now]);
    const summary = useMemo(() => summarize(rides), [rides]);
    const freshness = useMemo(() => feedFreshness(rides, now), [rides, now]);

    const verdicts = useMemo(() => {
        const map = new Map<string, UsualVerdict>();
        if (!now) return map;
        for (const r of rides) {
            if (!r.isOpen) continue;
            const v = usualVerdict(r.waitTime, typicalAt(profiles[r.id], now));
            if (v) map.set(r.id, v);
        }
        return map;
    }, [rides, profiles, now]);

    const outlooks = useMemo(() => {
        const map = new Map<string, RideAdvice>();
        if (!now) return map;
        for (const r of rides) {
            if (!r.isOpen) continue;
            const advice = rideOutlook(profiles[r.id], now, r.waitTime, r.history);
            if (advice) map.set(r.id, advice);
        }
        return map;
    }, [rides, profiles, now]);

    const parkCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        for (const r of rides) counts[r.parkName] = (counts[r.parkName] ?? 0) + 1;
        return counts;
    }, [rides]);

    const filtered = useMemo(() => {
        let list = rides.slice();
        if (park) list = list.filter((r) => r.parkName === park.name);
        if (savedOnly) list = list.filter((r) => favs[r.id]);
        if (openOnly) list = list.filter((r) => r.isOpen);
        const query = q.trim().toLowerCase();
        if (query) list = list.filter((r) => r.name.toLowerCase().includes(query) || r.parkLabel.toLowerCase().includes(query));

        // Rides with a live wait sort ahead of everything else, whatever the order.
        const rank = (r: RideVM) => (r.isOpen && r.waitTime !== null ? 0 : 1);
        const wait = (r: RideVM) => r.waitTime ?? 0;
        const byName = (a: RideVM, b: RideVM) => a.name.localeCompare(b.name);
        if (sort === "short") list.sort((a, b) => rank(a) - rank(b) || wait(a) - wait(b) || byName(a, b));
        else if (sort === "long") list.sort((a, b) => rank(a) - rank(b) || wait(b) - wait(a) || byName(a, b));
        else if (sort === "usual") {
            // Most under its usual wait first; rides with no "usual" yet go after those.
            const delta = (r: RideVM) => verdicts.get(r.id)?.delta ?? Number.POSITIVE_INFINITY;
            list.sort((a, b) => rank(a) - rank(b) || delta(a) - delta(b) || wait(a) - wait(b) || byName(a, b));
        } else list.sort(byName);
        return list;
    }, [rides, park, savedOnly, openOnly, q, sort, favs, verdicts]);

    const heading = HEADINGS[pacificDayPart(now ?? new Date())];

    if (!data) {
        return (
            <section style={SECTION} aria-busy={isLoading}>
                <h1 className="font-serif" style={{ fontWeight: 700, fontSize: "clamp(30px,4.6vw,46px)", lineHeight: 1.02, margin: "0 0 clamp(18px,2.4vh,24px)", letterSpacing: "-0.3px" }} suppressHydrationWarning>{heading}</h1>
                {error && !isLoading ? (
                    <Notice
                        title="Wait times are unavailable"
                        action={<button type="button" className="lm-btn lm-btn-gold" onClick={() => refresh()}>Try again</button>}
                    >
                        {error} This is usually brief — try again in a moment.
                    </Notice>
                ) : (
                    <div style={GRID}>
                        {Array.from({ length: 9 }, (_, i) => <RideCardSkeleton key={i} />)}
                    </div>
                )}
            </section>
        );
    }

    const anyFilter = !!(park || savedOnly || openOnly || q.trim());
    const clearFilters = () => window.history.replaceState(null, "", window.location.pathname);

    let subline: string;
    if (summary.openCount > 0) {
        subline = `${summary.openCount} of ${summary.total} attractions running · average wait ${summary.avgWait} min`;
    } else if (freshness.feedDelayed) {
        subline = "Waiting on fresh numbers from the park.";
    } else {
        subline = "Nothing is posting a wait right now — the park is likely closed. Open any ride to see its usual day.";
    }

    return (
        <section style={SECTION}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "10px 18px", marginBottom: "clamp(16px,2.2vh,22px)" }}>
                <div style={{ minWidth: 0 }}>
                    <h1 className="font-serif" style={{ fontWeight: 700, fontSize: "clamp(30px,4.6vw,46px)", lineHeight: 1.02, margin: 0, letterSpacing: "-0.3px" }} suppressHydrationWarning>{heading}</h1>
                    <p style={{ margin: "7px 0 0", color: "var(--ink-2)", fontSize: 15 }}>{subline}</p>
                </div>
                <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 14 }}>
                <div style={{ position: "relative", flex: 1, minWidth: 210 }}>
                    <span aria-hidden="true" style={{ position: "absolute", left: 15, top: "50%", transform: "translateY(-50%)", zIndex: 1, display: "flex", color: "var(--ink-3)", pointerEvents: "none" }}>
                        <svg viewBox="0 0 24 24" width="18" height="18" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2, strokeLinecap: "round" }}>
                            <circle cx="11" cy="11" r="7" />
                            <line x1="21" y1="21" x2="16.5" y2="16.5" />
                        </svg>
                    </span>
                    <input
                        type="search"
                        value={q}
                        onChange={(e) => setParam("q", e.target.value)}
                        placeholder="Search attractions or parks…"
                        aria-label="Search attractions or parks"
                        className="lm-input"
                        autoComplete="off"
                        spellCheck={false}
                    />
                    {q && (
                        <button type="button" onClick={() => setParam("q", null)} aria-label="Clear search" className="lm-icon-btn" style={{ position: "absolute", right: 8, top: "50%", marginTop: -16, zIndex: 1, width: 32, height: 32, border: "none", background: "transparent" }}>
                            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2.2, strokeLinecap: "round" }}>
                                <line x1="6" y1="6" x2="18" y2="18" />
                                <line x1="18" y1="6" x2="6" y2="18" />
                            </svg>
                        </button>
                    )}
                </div>
                <div className="lm-seg-group" role="group" aria-label="Sort order">
                    {SORTS.map((s) => (
                        <button
                            key={s.key}
                            type="button"
                            className="lm-seg"
                            title={s.title}
                            aria-pressed={sort === s.key}
                            onClick={() => {
                                setSavedSort(s.key);
                                setParam("sort", s.key);
                            }}
                        >
                            {s.label}
                        </button>
                    ))}
                </div>
            </div>

            <div data-hbar="1" role="group" aria-label="Filters" style={{ display: "flex", gap: 8, overflowX: "auto", padding: "3px 3px 8px", margin: "0 -3px clamp(14px,2vh,20px)", WebkitOverflowScrolling: "touch" }}>
                <button type="button" className="lm-chip" aria-pressed={!park} onClick={() => setParam("park", null)}>
                    <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", background: "var(--gold)", flex: "none" }} />
                    All Parks
                    <span className="lm-chip-count">{rides.length}</span>
                </button>
                {PARKS.map((p) => (
                    <button
                        key={p.slug}
                        type="button"
                        className="lm-chip"
                        aria-pressed={park?.slug === p.slug}
                        onClick={() => setParam("park", p.slug)}
                        style={{ ["--chip-hue" as string]: p.hue }}
                    >
                        <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", background: p.hue, flex: "none" }} />
                        {p.label}
                        <span className="lm-chip-count">{parkCounts[p.name] ?? 0}</span>
                    </button>
                ))}
                <span aria-hidden="true" style={{ width: 1, alignSelf: "stretch", margin: "6px 4px", background: "var(--line)", flex: "none" }} />
                <button type="button" className="lm-chip" aria-pressed={savedOnly} onClick={() => setParam("show", savedOnly ? null : "saved")}>
                    <HeartIcon filled={savedOnly || favCount > 0} size={14} />
                    Saved
                    <span className="lm-chip-count">{favCount}</span>
                </button>
                <button type="button" className="lm-chip" aria-pressed={openOnly} onClick={() => setParam("open", openOnly ? null : "1")} style={{ ["--chip-hue" as string]: "var(--open)" }}>
                    <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", background: "var(--open)", flex: "none" }} />
                    Open now
                    <span className="lm-chip-count">{summary.openCount}</span>
                </button>
            </div>

            {sort === "usual" && verdicts.size === 0 && summary.openCount > 0 && (
                <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "var(--ink-3)" }}>
                    Working out what&apos;s usual for this hour from the last four weeks…
                </p>
            )}

            {filtered.length > 0 ? (
                <div style={GRID}>
                    {filtered.map((ride) => (
                        <RideCard key={ride.id} ride={ride} isFav={isFav(ride.id)} onToggleFav={toggleFav} verdict={verdicts.get(ride.id) ?? null} outlook={outlooks.get(ride.id) ?? null} />
                    ))}
                </div>
            ) : savedOnly && favCount === 0 ? (
                <Notice
                    title="No saved rides yet"
                    action={<button type="button" className="lm-btn" onClick={() => setParam("show", null)}>Browse all attractions</button>}
                >
                    Tap the heart on any ride to keep it here, so your must-dos are one tap away.
                </Notice>
            ) : (
                <Notice
                    title="No attractions match"
                    action={anyFilter ? <button type="button" className="lm-btn" onClick={clearFilters}>Clear filters</button> : undefined}
                >
                    Try a different search, park or filter.
                </Notice>
            )}
        </section>
    );
}
