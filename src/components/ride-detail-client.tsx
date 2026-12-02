"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import { useFilteredRideHistory } from "@/hooks/use-filtered-ride-history";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfile } from "@/hooks/use-typical";
import { useLocalValue } from "@/lib/local-store";
import { calculateWaitTimeTrends } from "@/lib/trend-calculator";
import { buildRideList, feedFreshness } from "@/lib/ride-list";
import { formatMinuteOfDay, formatParkTime, formatParkTimeRounded, parkDayOf } from "@/lib/pacific-time";
import { isOperating, measuredMeta, parkDayHistory, rideStats, statusMeta, trendInfo, waitColor } from "@/lib/wait-format";
import {
    dayTypeOf,
    patternForecast,
    rideAdvice,
    typicalAt,
    typicalDaySummary,
    usualVerdict,
    type DayType,
    type ForecastPoint,
    type RideAdvice,
    type TypicalProfile,
} from "@/lib/typical";
import type { RideHistoryEntry, WaitTimesResponse } from "@/lib/types";
import TimeFilterSelector, { isTimeFilter, type TimeFilter } from "@/components/time-filter-selector";
import WaitTimeChart from "@/components/wait-time-chart";
import WaitTimeTrendChart from "@/components/wait-time-trend-chart";
import DayOutlookChart from "@/components/day-outlook-chart";
import { DetailSkeleton } from "@/components/skeletons";
import { ArrowIcon, HeartIcon, LiveStatus, Notice, ParkTag, SparkleIcon, StatusPill } from "@/components/bits";

interface RideDetailClientProps {
    rideId: string;
    initialData: WaitTimesResponse | null;
}

const SECTION: React.CSSProperties = {
    width: "min(1180px,100%)",
    margin: "0 auto",
    padding: "clamp(20px,3vh,32px) clamp(16px,3vw,30px) clamp(60px,8vh,90px)",
};

const PANEL_PAD: React.CSSProperties = { padding: "clamp(16px,2vw,24px)", marginBottom: "clamp(12px,1.8vh,18px)" };

const DAY_TYPE_LABEL: Record<DayType, string> = { weekday: "Mon–Thu", weekend: "Fri–Sun" };

interface Downtime {
    /** When the current non-operating spell began, if today's samples show it. */
    since: Date | null;
    /** Whether the ride posted a wait at any point earlier today. */
    ranToday: boolean;
}

/** How the ride came to be offline, from today's samples (oldest first). */
function downtime(history: RideHistoryEntry[]): Downtime {
    const ranToday = history.some((h) => h.status === "OPERATING");
    const current = history[history.length - 1]?.status;
    let since: string | null = null;
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].status !== current) break;
        since = history[i].snapshotTime;
    }
    return { since: since ? new Date(since) : null, ranToday };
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
    const todayHistory = useMemo(() => parkDayHistory(rideHistory ?? [], now ?? undefined), [rideHistory, now]);
    const rangeHistory = useFilteredRideHistory(rideHistory, range, now);
    const stats = useMemo(() => rideStats(todayHistory), [todayHistory]);
    const trend = useMemo(() => trendInfo(todayHistory), [todayHistory]);
    const deltas = useMemo(() => calculateWaitTimeTrends(rangeHistory), [rangeHistory]);

    const live = !!ride && ride.isOpen && ride.waitTime !== null;
    const currentWait = live ? ride.waitTime : null;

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

    // The park day (4 AM → 4 AM) decides which "usual" applies and where the chart starts.
    const today = useMemo(() => (now ? parkDayOf(now) : null), [now]);
    const todayType = today ? dayTypeOf(today.weekday) : null;
    const cells = profile && todayType ? profile[todayType] : [];

    if (!ride) {
        if (!data && error && !isLoading) {
            return (
                <section style={SECTION}>
                    <BackLink />
                    <Notice title="Wait times are unavailable" action={<button type="button" className="lm-btn lm-btn-gold" onClick={() => refresh()}>Try again</button>}>
                        {error} This is usually brief — try again in a moment.
                    </Notice>
                </section>
            );
        }
        if (!data) return <DetailSkeleton />;
        return (
            <section style={SECTION}>
                <BackLink />
                <Notice title="Attraction not found" action={<Link href="/wait-times" className="lm-btn lm-btn-gold">See all attractions</Link>}>
                    We couldn&apos;t find live data for this attraction. It may have been renamed or removed.
                </Notice>
            </section>
        );
    }

    const status = statusMeta(ride.status, ride.waitTime, { stale: ride.isStale });
    const saved = isFav(ride.id);
    const measured = live ? measuredMeta(ride.waitTime, ride.measuredWait) : null;
    const hasTodayData = todayHistory.some((h) => h.waitTime !== null && isOperating(h.status ?? "OPERATING"));
    const hasChart = !!now && (hasTodayData || cells.some(Boolean));
    const typeLabel = todayType ? DAY_TYPE_LABEL[todayType] : "";

    return (
        <section style={SECTION}>
            <BackLink />

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 14, marginBottom: "clamp(16px,2.2vh,22px)" }}>
                <div style={{ minWidth: 0 }}>
                    <div style={{ marginBottom: 11 }}><ParkTag label={ride.parkLabel} hue={ride.hue} /></div>
                    <h1 className="font-serif" style={{ fontWeight: 700, fontSize: "clamp(32px,5.4vw,54px)", lineHeight: 1, margin: 0, letterSpacing: "-0.4px" }}>{ride.name}</h1>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", marginTop: 12 }}>
                        <StatusPill status={status} pulse size="md" />
                        <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
                    </div>
                </div>
                <button type="button" onClick={() => toggleFav(ride.id)} aria-pressed={saved} className="lm-btn">
                    <HeartIcon filled={saved} size={17} />
                    {saved ? "Saved" : "Save"}
                </button>
            </div>

            {live ? (
                <div className="lm-panel" style={{ ...PANEL_PAD, display: "grid", gap: "clamp(16px,2.4vw,28px)", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", alignItems: "center", background: "linear-gradient(165deg,var(--card-3),var(--card-2))" }}>
                    <div>
                        <div className="lm-eyebrow" style={{ marginBottom: 8 }}>Right now</div>
                        <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                            <span style={{ fontWeight: 800, fontSize: "clamp(52px,8vw,68px)", lineHeight: 0.95, color: waitColor(currentWait), fontVariantNumeric: "tabular-nums" }}>{currentWait}</span>
                            <span style={{ fontSize: 17, color: "var(--ink-3)", fontWeight: 600 }}>min posted</span>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 12, fontSize: 14.5, color: "var(--ink-2)" }}>
                            {verdict && (
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                                    {verdict.kind !== "typical" && <ArrowIcon rot={verdict.kind === "quieter" ? 180 : 0} color={verdict.color} />}
                                    <span>
                                        <b style={{ color: verdict.kind === "typical" ? "var(--ink)" : verdict.color }}>{verdict.label}</b>
                                        {verdict.kind === "typical"
                                            ? ` — around ${verdict.usual} min is normal for this hour.`
                                            : ` — ${Math.abs(verdict.delta)} min ${verdict.delta < 0 ? "under" : "over"} the usual ${verdict.usual} for this hour.`}
                                    </span>
                                </span>
                            )}
                            {trend && trend.dir !== "flat" && (
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                                    <ArrowIcon rot={trend.rot} color={trend.color} />
                                    <span><b style={{ color: trend.color }}>{trend.label}</b> from half an hour ago.</span>
                                </span>
                            )}
                            {measured && (
                                <span>
                                    Guests measured <b style={{ color: "var(--ink)" }}>{measured.value} min</b> · <span style={{ color: measured.color, fontWeight: 600 }}>{measured.label}</span>
                                </span>
                            )}
                        </div>
                    </div>
                    <AdviceBox advice={advice} loading={!now || (profileLoading && !predictions?.length)} />
                </div>
            ) : (
                <div className="lm-panel" style={{ ...PANEL_PAD, display: "flex", gap: 16, alignItems: "flex-start" }}>
                    <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 46, height: 46, borderRadius: 14, background: status.bg, color: status.color, flex: "none" }}>
                        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>
                            <circle cx="12" cy="12" r="9" />
                            <line x1="12" y1="7.5" x2="12" y2="12.5" />
                            <circle cx="12" cy="16" r="0.6" style={{ fill: "currentColor" }} />
                        </svg>
                    </span>
                    <div style={{ minWidth: 0 }}>
                        <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 25, margin: "0 0 4px", color: "var(--ink)" }}>{offlineTitle(status.kind)}</h2>
                        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, color: "var(--ink-2)" }}>
                            {offlineMessage(status.kind, ride.waitTime, ride.lastUpdated, downtime(todayHistory), profile, today?.weekday ?? null)}
                        </p>
                    </div>
                </div>
            )}

            <div style={{ display: "grid", gap: "clamp(12px,1.6vw,16px)", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,150px),1fr))", marginBottom: "clamp(12px,1.8vh,18px)" }}>
                <StatCard
                    label="Usual for now"
                    value={usualNow ? Math.round(usualNow.p50) : null}
                    color="var(--ink)"
                    note={usualNow ? `${typeLabel} · typically ${Math.round(usualNow.p25)}–${Math.round(usualNow.p75)}` : profileLoading || !now ? "Reading the last four weeks…" : profile ? "Usually closed at this hour" : "Not enough history yet"}
                />
                <StatCard label="Peak today" value={stats.hasData ? stats.peak : null} color="var(--busy)" note={stats.hasData ? `around ${stats.peakTime}` : "No waits posted yet today"} />
                <StatCard label="Quietest today" value={stats.hasData ? stats.best : null} color="var(--open)" note={stats.hasData ? `around ${stats.bestTime}` : "No waits posted yet today"} />
                <StatCard label="Today's average" value={stats.hasData ? stats.avg : null} color="var(--ink)" note={stats.hasData ? "across today's open hours" : "No waits posted yet today"} />
            </div>

            {!hasChart && (!now || profileLoading) && (
                <div className="lm-skeleton" aria-hidden="true" style={{ height: 380, borderRadius: 22, marginBottom: "clamp(12px,1.8vh,18px)" }} />
            )}

            {hasChart && now && (
                <div className="lm-panel" style={PANEL_PAD}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px 16px", flexWrap: "wrap", marginBottom: 14 }}>
                        <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 24, margin: 0, color: "var(--ink)" }}>
                            {forecast.length ? "Today, and what’s ahead" : "Today against a usual day"}
                        </h2>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: 12, color: "var(--ink-2)", fontWeight: 600 }}>
                            <LegendKey label="Today" swatch={<span style={{ width: 18, height: 3, borderRadius: 2, background: "var(--gold)" }} />} />
                            {forecast.length > 0 && <LegendKey label="Forecast & likely range" swatch={<span style={{ width: 18, height: 0, borderTop: "3px dashed var(--gold)" }} />} />}
                            {cells.some(Boolean) && <LegendKey label={`Usual ${typeLabel}`} swatch={<span style={{ width: 18, height: 10, borderRadius: 3, background: "color-mix(in srgb, var(--ink-3) 30%, transparent)", borderTop: "2px dotted var(--ink-3)" }} />} />}
                        </div>
                    </div>
                    <DayOutlookChart history={todayHistory} cells={cells} forecast={forecast} currentWait={currentWait} now={now} dayStart={today!.midnight} />
                    <p style={{ margin: "12px 0 0", fontSize: 12.5, lineHeight: 1.5, color: "var(--ink-3)" }}>
                        {forecastSource === "model" && "Forecast from the Line Magic prediction model; the shaded band is its likely range. "}
                        {forecastSource === "pattern" && `Forecast = this ride’s usual ${typeLabel} pattern, adjusted for how today is running; the shaded band is the likely range. `}
                        {cells.some(Boolean) && "“Usual” is the middle half of the last four weeks at each time of day."} All times are park time (Pacific).
                    </p>
                </div>
            )}

            <UsualDayPanel profile={profile} todayType={todayType} />

            {rideHistory && rideHistory.length > 0 && (
                <div className="lm-panel" style={PANEL_PAD}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                        <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 24, margin: 0, color: "var(--ink)" }}>Posted waits</h2>
                        <TimeFilterSelector value={range} onValueChange={setRange} />
                    </div>
                    {rangeHistory.some((h) => h.waitTime !== null && isOperating(h.status ?? "OPERATING")) ? (
                        <>
                            <WaitTimeChart history={rangeHistory} />
                            <div style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--ink-3)", fontWeight: 600, marginTop: 10 }}>
                                <LegendKey label="Light (≤ 20)" swatch={<Swatch color="var(--open)" />} />
                                <LegendKey label="Moderate (≤ 45)" swatch={<Swatch color="var(--mod)" />} />
                                <LegendKey label="Busy" swatch={<Swatch color="var(--busy)" />} />
                            </div>
                        </>
                    ) : (
                        <p style={{ margin: 0, padding: "28px 0", textAlign: "center", fontSize: 14.5, color: "var(--ink-3)" }}>
                            No waits were posted in this range. Try a longer one.
                        </p>
                    )}
                </div>
            )}

            {deltas.length >= 2 && (
                <div className="lm-panel" style={PANEL_PAD}>
                    <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 24, margin: "0 0 3px", color: "var(--ink)" }}>How the line is moving</h2>
                    <p style={{ margin: "0 0 12px", fontSize: 14, color: "var(--ink-2)" }}>
                        Change between consecutive readings{trend ? ` — ${trend.label.toLowerCase()} over the last half hour.` : "."}
                    </p>
                    <WaitTimeTrendChart trends={deltas} />
                </div>
            )}
        </section>
    );
}

function BackLink() {
    return (
        <Link href="/wait-times" style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--ink-2)", fontWeight: 700, fontSize: 14.5, padding: "8px 6px 8px 0", marginBottom: 12, textDecoration: "none", borderRadius: 8 }}>
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}>
                <polyline points="15 18 9 12 15 6" />
            </svg>
            All attractions
        </Link>
    );
}

function offlineTitle(kind: string): string {
    switch (kind) {
        case "down": return "Temporarily down";
        case "refurb": return "Closed for refurbishment";
        case "delayed": return "Live data is delayed";
        case "closed": return "Closed right now";
        case "open": return "Open — no wait posted";
        default: return "No live data right now";
    }
}

function offlineMessage(
    kind: string,
    lastWait: number | null,
    lastUpdated: string | null,
    down: Downtime,
    profile: TypicalProfile | null,
    weekday: number | null,
): string {
    const summary = weekday !== null ? typicalDaySummary(profile, weekday) : null;
    const hours = summary ? ` On a day like today it usually posts waits from ${formatMinuteOfDay(summary.opensAt)} to ${formatMinuteOfDay(summary.closesAt)}.` : "";
    switch (kind) {
        case "down":
            return `${down.ranToday
                ? `It stopped running${down.since ? ` around ${formatParkTime(down.since)}` : ""}.`
                : "It hasn’t opened yet today."} This page updates as soon as it’s running again.`;
        case "refurb":
            return "It’s out for scheduled work, and the feed doesn’t publish a reopening date. Its usual pattern is below for planning a later visit.";
        case "delayed":
            return `We haven’t had a fresh reading${lastUpdated ? ` since ${formatParkTime(new Date(lastUpdated))}` : ""}${lastWait !== null ? ` (it was ${lastWait} min then)` : ""}, so we’re not showing it as live.`;
        case "closed":
            return `It isn’t running at the moment.${hours}`;
        case "open":
            return "It’s operating, but no standby wait is being posted right now.";
        default:
            return `The feed isn’t reporting a status for this attraction.${hours}`;
    }
}

const ADVICE_STYLE: Record<RideAdvice["kind"], { color: string; rot: number }> = {
    wait: { color: "var(--open)", rot: 180 },
    go: { color: "var(--busy)", rot: 0 },
    steady: { color: "var(--ink-2)", rot: 90 },
};

function AdviceBox({ advice, loading }: { advice: RideAdvice | null; loading: boolean }) {
    if (!advice) {
        return (
            <div style={{ padding: 16, borderRadius: 16, background: "var(--card-2)", border: "1px solid var(--line-2)" }}>
                <div className="lm-eyebrow" style={{ marginBottom: 6 }}>Next few hours</div>
                <div style={{ fontSize: 14.5, color: "var(--ink-3)" }}>
                    {loading ? "Working out where this line is heading…" : "No forecast for this ride right now."}
                </div>
            </div>
        );
    }
    const look = ADVICE_STYLE[advice.kind];
    return (
        <div style={{ padding: 16, borderRadius: 16, background: "var(--card-2)", border: "1px solid var(--line-2)" }}>
            <div className="lm-eyebrow" style={{ marginBottom: 6 }}>Next few hours</div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
                <span style={{ display: "flex", marginTop: 7 }}><ArrowIcon rot={look.rot} color={look.color} size={16} /></span>
                <span className="font-serif" style={{ fontWeight: 700, fontSize: 25, lineHeight: 1.1, color: "var(--ink)" }}>
                    {advice.title}
                    {advice.kind === "wait" && advice.at ? ` · around ${formatParkTimeRounded(new Date(advice.at))}` : ""}
                </span>
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 14.5, lineHeight: 1.5, color: "var(--ink-2)" }}>
                {advice.detail}
                {advice.kind === "go" && advice.at ? ` (by about ${formatParkTimeRounded(new Date(advice.at))})` : ""}
            </p>
        </div>
    );
}

function StatCard({ label, value, color, note }: { label: string; value: number | null; color: string; note: string }) {
    return (
        <div className="lm-panel" style={{ padding: 18, borderRadius: 18 }}>
            <div className="lm-eyebrow" style={{ marginBottom: 8 }}>{label}</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 5 }}>
                <span style={{ fontWeight: 800, fontSize: 34, lineHeight: 1, color: value === null ? "var(--ink-3)" : color, fontVariantNumeric: "tabular-nums" }}>{value ?? "—"}</span>
                {value !== null && <span style={{ fontSize: 14, color: "var(--ink-3)", fontWeight: 600 }}>min</span>}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 6 }}>{note}</div>
        </div>
    );
}

/** "A usual day" for both day types — the planning view, shown even when the ride is closed. */
function UsualDayPanel({ profile, todayType }: { profile: TypicalProfile | null; todayType: DayType | null }) {
    if (!profile) return null;
    // Any weekday index of each type will do: Tuesday (2) and Saturday (6).
    const rows = ([["weekday", 2], ["weekend", 6]] as const)
        .map(([type, weekday]) => ({ type, summary: typicalDaySummary(profile, weekday) }))
        .filter((r) => r.summary);
    if (rows.length === 0) return null;

    return (
        <div className="lm-panel" style={PANEL_PAD}>
            <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 4 }}>
                <SparkleIcon size={17} glow />
                <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 24, margin: 0, color: "var(--ink)" }}>A usual day here</h2>
            </div>
            <p style={{ margin: "0 0 14px", fontSize: 14, color: "var(--ink-2)" }}>For planning ahead — the pattern from the last {profile.windowDays || 28} days.</p>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))" }}>
                {rows.map(({ type, summary }) => (
                    <div key={type} style={{ padding: 15, borderRadius: 16, background: "var(--card-2)", border: `1px solid ${type === todayType ? "var(--line)" : "var(--line-2)"}` }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                            <span style={{ fontWeight: 800, fontSize: 15, color: "var(--ink)" }}>{DAY_TYPE_LABEL[type]}</span>
                            {type === todayType && <span style={{ fontSize: 11.5, fontWeight: 700, padding: "2px 8px", borderRadius: 999, color: "var(--gold-2)", background: "var(--glow)" }}>today</span>}
                        </div>
                        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", fontSize: 14 }}>
                            <dt style={{ color: "var(--ink-3)" }}>Quietest</dt>
                            <dd style={{ margin: 0, color: "var(--ink)" }}><b style={{ color: "var(--open)" }}>~{summary!.quietest.wait} min</b> around {formatMinuteOfDay(summary!.quietest.minuteOfDay)}</dd>
                            <dt style={{ color: "var(--ink-3)" }}>Busiest</dt>
                            <dd style={{ margin: 0, color: "var(--ink)" }}><b style={{ color: "var(--busy)" }}>~{summary!.peak.wait} min</b> around {formatMinuteOfDay(summary!.peak.minuteOfDay)}</dd>
                            <dt style={{ color: "var(--ink-3)" }}>Running</dt>
                            <dd style={{ margin: 0, color: "var(--ink)" }}>{formatMinuteOfDay(summary!.opensAt)} – {formatMinuteOfDay(summary!.closesAt)}</dd>
                        </dl>
                    </div>
                ))}
            </div>
            <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--ink-3)" }}>
                “Quietest” skips the first and last hour of the day, when nearly every line is short.
            </p>
        </div>
    );
}

function LegendKey({ label, swatch }: { label: string; swatch: React.ReactNode }) {
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {swatch}
            {label}
        </span>
    );
}

function Swatch({ color }: { color: string }) {
    return <span style={{ width: 9, height: 9, borderRadius: 3, background: color }} />;
}
