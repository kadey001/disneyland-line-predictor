"use client";

import "@/styles/detail.css";
import { useMemo } from "react";
import Link from "next/link";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import { useFilteredRideHistory } from "@/hooks/use-filtered-ride-history";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfile } from "@/hooks/use-typical";
import { useLocalValue } from "@/lib/local-store";
import { buildRideList, feedFreshness } from "@/lib/ride-list";
import { formatMinuteOfDay, formatParkTime, parkDayOf } from "@/lib/pacific-time";
import { isOperating, measuredMeta, parkDayHistory, rideStats, statusMeta, trendInfo } from "@/lib/wait-format";
import { dayTypeOf, patternForecast, rideAdvice, roundToPostedStep, typicalAt, usualVerdict, type ForecastPoint, type TypicalCell } from "@/lib/typical";
import { formatWaitRange, hoursAhead, openingInfo, postedSpanMin, shorterNearby, todayVersusUsual, type OpeningInfo } from "@/lib/ride-detail";
import type { RideHistoryEntry, WaitTimesResponse } from "@/lib/types";
import TimeFilterSelector, { isTimeFilter, type TimeFilter } from "@/components/time-filter-selector";
import WaitTimeChart from "@/components/wait-time-chart";
import DayOutlookChart from "@/components/day-outlook-chart";
import { BackLink, SaveButton, ShareButton } from "@/components/detail-actions";
import { DAY_TYPE_LABEL, DecisionPanel, NearbyRides, OfflinePanel, Stat, UsualDayPanel } from "@/components/detail-panels";
import { DetailSkeleton } from "@/components/skeletons";
import { LiveStatus, Notice, ParkTag, StatusPill } from "@/components/bits";

interface RideDetailClientProps {
    rideId: string;
    initialData: WaitTimesResponse | null;
}

const NO_HISTORY: RideHistoryEntry[] = [];
const NO_CELLS: (TypicalCell | null)[] = [];

const wasPosted = (h: RideHistoryEntry) => h.waitTime !== null && isOperating(h.status ?? "OPERATING");

interface Downtime {
    /** When it stopped after its last posted wait today, if it ran today. */
    since: Date | null;
    /** The last wait posted today, if there was one. */
    lastPosted: { wait: number; at: Date } | null;
}

/** How the ride came to be offline, from today's samples (oldest first). */
function downtime(history: RideHistoryEntry[]): Downtime {
    let i = history.length - 1;
    while (i >= 0 && !wasPosted(history[i])) i--;
    const last = history[i];
    const stopped = last && history[i + 1];
    return {
        since: stopped ? new Date(stopped.snapshotTime) : null,
        lastPosted: last ? { wait: last.waitTime as number, at: new Date(last.snapshotTime) } : null,
    };
}

export default function RideDetailClient({ rideId, initialData }: RideDetailClientProps) {
    const { data, error, isLoading, isRefreshing, refresh } = useWaitTimesData({ initialData, selectedRideId: rideId });
    const now = useNow();
    const { profile, isLoading: profileLoading } = useTypicalProfile(rideId);
    const { isFav, toggleFav } = useFavorites();
    const [storedRange, setRange] = useLocalValue<TimeFilter>("lineMagic.range", "last-4-hours");
    const range: TimeFilter = isTimeFilter(storedRange) ? storedRange : "last-4-hours";

    const rides = useMemo(() => buildRideList(data, now), [data, now]);
    const ride = useMemo(() => rides.find((r) => r.id === rideId) ?? null, [rides, rideId]);
    const freshness = useMemo(() => feedFreshness(rides, now), [rides, now]);

    const rideHistory = data?.groupedRidesHistory?.[rideId];
    // "Today" waits for the clock (null until mounted), so the server's first
    // render and the browser's always agree.
    const todayHistory = useMemo(() => (now ? parkDayHistory(rideHistory ?? NO_HISTORY, now) : NO_HISTORY), [rideHistory, now]);
    const rangeHistory = useFilteredRideHistory(rideHistory, range, now);
    const stats = useMemo(() => rideStats(todayHistory), [todayHistory]);

    const live = !!ride && ride.isOpen && ride.waitTime !== null;
    const currentWait = live ? ride.waitTime : null;
    // trendInfo reads "steady" when nothing is old enough to compare with, so
    // just after opening (or reopening data) say nothing rather than that.
    const span = useMemo(() => postedSpanMin(todayHistory), [todayHistory]);
    const trend = useMemo(() => (live && span >= 15 ? trendInfo(todayHistory) : null), [live, span, todayHistory]);

    const usualNow = useMemo(() => (now ? typicalAt(profile, now) : null), [profile, now]);
    const verdict = useMemo(() => usualVerdict(currentWait, usualNow), [currentWait, usualNow]);

    // Prefer the trained model's forecast (ride_prediction, served as
    // groupedPredictions). Until that job is serving, fall back to the pattern
    // forecast: this ride's usual curve, shifted by how today has been running.
    const predictions = data?.groupedPredictions?.[rideId];
    const { forecast, forecastSource } = useMemo((): { forecast: ForecastPoint[]; forecastSource: "model" | "pattern" | null } => {
        if (!now || currentWait === null) return { forecast: [], forecastSource: null };
        const nowMs = now.getTime();
        const modelPoints = (predictions ?? [])
            .map((p) => ({ time: p.targetTime, horizonMin: Math.round((new Date(p.targetTime).getTime() - nowMs) / 60000), wait: p.predictedWait, lower: p.lowerWait, upper: p.upperWait }))
            .filter((p) => p.horizonMin > 0)
            .sort((a, b) => a.horizonMin - b.horizonMin);
        if (modelPoints.length >= 2) return { forecast: modelPoints, forecastSource: "model" };
        const pattern = patternForecast(profile, now, currentWait, { recent: todayHistory });
        return pattern.length >= 2 ? { forecast: pattern, forecastSource: "pattern" } : { forecast: [], forecastSource: null };
    }, [predictions, profile, now, currentWait, todayHistory]);
    const advice = useMemo(() => rideAdvice(forecast, currentWait), [forecast, currentWait]);
    const hours = useMemo(() => (now ? hoursAhead(forecast, currentWait, now) : []), [forecast, currentWait, now]);

    // The park day (4 AM → 4 AM) decides which "usual" applies and where the chart starts.
    const today = useMemo(() => (now ? parkDayOf(now) : null), [now]);
    const todayType = today ? dayTypeOf(today.weekday) : null;
    const cells = profile && todayType ? profile[todayType] : NO_CELLS;
    const opening = useMemo(() => (now ? openingInfo(profile, now) : null), [profile, now]);
    const versusUsual = useMemo(() => (today ? todayVersusUsual(todayHistory, cells, today.midnight) : null), [todayHistory, cells, today]);
    const nearby = useMemo(() => (ride ? shorterNearby(rides, ride) : []), [rides, ride]);

    if (!ride) {
        if (!data && error && !isLoading) {
            return (
                <section className="ld">
                    <div className="ld-bar"><BackLink /></div>
                    <Notice title="Wait times are unavailable" action={<button type="button" className="lm-btn lm-btn-gold" onClick={() => refresh()}>Try again</button>}>
                        {error} This is usually brief — try again in a moment.
                    </Notice>
                </section>
            );
        }
        if (!data) return <DetailSkeleton />;
        return (
            <section className="ld">
                <div className="ld-bar"><BackLink /></div>
                <Notice title="Attraction not found" action={<Link href="/wait-times" className="lm-btn lm-btn-gold">See all attractions</Link>}>
                    We couldn&apos;t find live data for this attraction. It may have been renamed or removed.
                </Notice>
            </section>
        );
    }

    // A ride that broke down before closing still reads DOWN all night; once the
    // park is shut, "closed" is the useful description.
    const overnight = freshness.resting && ride.status === "DOWN" && opening?.phase !== "during";
    const status = statusMeta(overnight ? "CLOSED" : ride.status, ride.waitTime, { stale: ride.isStale });
    const measured = live ? measuredMeta(ride.waitTime, ride.measuredWait) : null;
    const hasTodayData = todayHistory.some(wasPosted);
    const hasStats = stats.hasData && span >= 60;
    const hasUsual = cells.some(Boolean);
    const pending = !now || (profileLoading && !predictions?.length);
    // With under an hour of readings there is nothing to draw until the usual curve lands.
    const holdChart = pending && !hasStats;
    const typeLabel = todayType ? DAY_TYPE_LABEL[todayType] : "";
    const down = downtime(todayHistory);

    const shareText = live
        ? `${ride.name}: ${currentWait} min posted${ride.lastUpdated ? ` at ${formatParkTime(new Date(ride.lastUpdated))}` : ""}`
        : `${ride.name} wait times`;

    const facts: { label: string; value: string }[] = [];
    if (!live && now) {
        if (status.kind !== "refurb") {
            if (opening && opening.phase !== "during") {
                facts.push({ label: "Usually opens", value: `${formatMinuteOfDay(opening.opensAt)}${opening.phase === "after" ? " tomorrow" : ""}` });
                if (opening.firstHour) facts.push({ label: "First hour usually", value: formatWaitRange(opening.firstHour.lower, opening.firstHour.upper) });
            } else if (usualNow) {
                facts.push({ label: "Usual at this hour", value: formatWaitRange(usualNow.p25, usualNow.p75) });
            }
        }
        if (down.lastPosted) facts.push({ label: "Last posted", value: `${down.lastPosted.wait} min at ${formatParkTime(down.lastPosted.at)}` });
    }

    const nearbyPanel = <NearbyRides rides={nearby} ride={ride} live={live} />;

    return (
        <section className="ld">
            <div className="ld-bar">
                <BackLink />
                <div className="ld-actions">
                    <ShareButton name={ride.name} text={shareText} />
                    <SaveButton name={ride.name} saved={isFav(ride.id)} onToggle={() => toggleFav(ride.id)} />
                </div>
            </div>

            <div className="ld-tags">
                <ParkTag label={ride.parkLabel} hue={ride.hue} />
                <StatusPill status={status} pulse />
            </div>
            <h1 className="font-serif ld-name">{ride.name}</h1>
            <div className="ld-live">
                <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
            </div>

            {live ? (
                <DecisionPanel
                    wait={ride.waitTime as number}
                    usual={usualNow}
                    verdict={verdict}
                    trend={trend}
                    measured={measured}
                    advice={advice}
                    hours={hours}
                    opening={opening}
                    pending={pending}
                    source={`Estimated from ${forecastSource === "model" ? "the Line Magic prediction model" : `this ride’s usual ${typeLabel} and how today is running`}. About half the time, the posted wait lands inside the range shown.`}
                />
            ) : (
                <OfflinePanel
                    status={status}
                    title={offlineTitle(status.kind, opening, !!down.lastPosted)}
                    message={offlineMessage(status.kind, ride.waitTime, ride.lastUpdated, down, opening)}
                    facts={facts}
                    pending={pending}
                />
            )}

            {!live && nearbyPanel}

            {holdChart && <div className="lm-skeleton ld-chart-skeleton" aria-hidden="true" />}

            {!holdChart && now && today && (hasTodayData || hasUsual) && (
                <div className={`lm-panel ld-panel${hasStats ? " ld-outlook" : ""}`}>
                    <h2 className="ld-title">
                        {forecast.length ? "Today, and what’s ahead" : hasTodayData ? (hasUsual ? "Today against a usual day" : "Today so far") : "How today usually goes"}
                    </h2>
                    <DayOutlookChart history={todayHistory} cells={cells} profile={profile} weekday={today.weekday} dayLabel={typeLabel} forecast={forecast} currentWait={currentWait} now={now} dayStart={today.midnight} />
                    {hasTodayData && !hasStats && <p>Today’s low, high and average show up once it has been posting waits for an hour.</p>}
                    {hasStats && (
                        <dl className="ld-stats">
                            <Stat label="Quietest half hour" note={`around ${stats.bestTime}`}>{roundToPostedStep(stats.best)} min</Stat>
                            <Stat label="Longest posted" note={`around ${stats.peakTime}`}>{stats.peak} min</Stat>
                            {hasUsual && (
                                <Stat label="Today overall" note={versusUsual === null ? "not enough to compare" : versusUsual === 0 ? `in line with a usual ${typeLabel}` : `than a usual ${typeLabel}, on average`}>
                                    {versusUsual === null ? "Too early to say" : versusUsual === 0 ? "About usual" : `${Math.abs(versusUsual)} min ${versusUsual > 0 ? "longer" : "shorter"}`}
                                </Stat>
                            )}
                        </dl>
                    )}
                    <p className="ld-note">
                        {hasUsual && "The usual band covers the middle half of the last four weeks at each time of day. "}All times are park time (Pacific).
                    </p>
                </div>
            )}

            {live && nearbyPanel}

            {now && today && hasTodayData && (
                <div className="lm-panel ld-panel">
                    <div className="ld-title-row">
                        <h2 className="ld-title">Posted waits up close</h2>
                        <TimeFilterSelector value={range} onValueChange={setRange} />
                    </div>
                    {rangeHistory.some(wasPosted) ? (
                        <WaitTimeChart history={rangeHistory} now={now} dayStart={today.midnight} live={live} />
                    ) : (
                        <p className="ld-empty">
                            No waits were posted in this range.
                            {down.lastPosted && ` The last one was ${down.lastPosted.wait} min at ${formatParkTime(down.lastPosted.at)}.`}{" "}
                            {range !== "full-day" && <button type="button" className="ld-link" onClick={() => setRange("full-day")}>Show all of today</button>}
                        </p>
                    )}
                </div>
            )}

            <UsualDayPanel profile={profile} todayType={todayType} />
        </section>
    );
}

function offlineTitle(kind: string, opening: OpeningInfo | null, ranToday: boolean): string {
    switch (kind) {
        case "down": return ranToday ? "Temporarily down" : "Down, and yet to open today";
        case "refurb": return "Closed for refurbishment";
        case "delayed": return "Live data is delayed";
        case "closed": return opening?.phase === "before" ? "Not open yet" : opening?.phase === "after" ? "Closed for the day" : "Closed right now";
        case "open": return "Open, but no wait posted";
        default: return "No live data right now";
    }
}

function offlineMessage(kind: string, lastWait: number | null, lastUpdated: string | null, down: Downtime, opening: OpeningInfo | null): string {
    switch (kind) {
        case "down":
            return `${down.since ? `It stopped running around ${formatParkTime(down.since)}. ` : ""}There’s no published return time, but this page updates as soon as it’s running again.`;
        case "refurb":
            return "It’s out for scheduled work, and the feed doesn’t publish a reopening date.";
        case "delayed":
            return `We haven’t had a fresh reading${lastUpdated ? ` since ${formatParkTime(new Date(lastUpdated))}` : ""}${lastWait !== null ? ` (it was ${lastWait} min then)` : ""}, so we’re not showing it as live.`;
        case "closed":
            if (opening?.phase === "during") return "It usually runs at this hour, so it may have opened late or closed early today.";
            return opening ? "Going by the last few weeks, not an official schedule:" : "It isn’t running at the moment.";
        case "open":
            return "It’s running, but no standby wait is being posted right now.";
        default:
            return "The feed isn’t reporting a status for this attraction.";
    }
}
