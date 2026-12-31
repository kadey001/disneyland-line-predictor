"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfiles } from "@/hooks/use-typical";
import { buildRideList, feedFreshness, shortestPicks, summarize, type ParkSummary, type RideVM } from "@/lib/ride-list";
import { planDay, rideInsights, topPick, underUsual, withPostedWaits, worthTiming, type DayPlan, type PlanStop, type TopPick } from "@/lib/home-picks";
import { PARKS, type ParkMeta } from "@/lib/parks";
import { useLocalValue } from "@/lib/local-store";
import { typicalAt, type RideAdvice, type TypicalProfiles } from "@/lib/typical";
import { formatMinuteOfDay, formatParkTimeRounded, pacificParts, parkDayOf, weekdayName } from "@/lib/pacific-time";
import { statusMeta, waitColor } from "@/lib/wait-format";
import type { WaitTimesResponse } from "@/lib/types";
import { HeartIcon, LiveStatus, Notice, OutlookLine, plainError, UsualBadge } from "@/components/bits";
import UsualDayStrip from "@/components/usual-day-strip";

interface HomeClientProps {
    initialData: WaitTimesResponse | null;
}

const NO_PARK = "";
/** How long to hold space for usual-wait panels before settling for the page without them. */
const USUAL_PATIENCE_MS = 12_000;

export default function HomeClient({ initialData }: HomeClientProps) {
    const { data, error, isLoading, isRefreshing, refresh } = useWaitTimesData({ initialData });
    const now = useNow();
    const profiles = useTypicalProfiles();
    const { favs } = useFavorites();
    // The park you're standing in; remembered, because it rarely changes mid-day.
    const [parkSlug, setParkSlug] = useLocalValue<string>("lineMagic.homePark", NO_PARK);
    const park = PARKS.find((p) => p.slug === parkSlug) ?? null;

    const allRides = useMemo(() => withPostedWaits(buildRideList(data, now)), [data, now]);
    const rides = useMemo(() => (park ? allRides.filter((r) => r.parkName === park.name) : allRides), [allRides, park]);
    const freshness = useMemo(() => feedFreshness(allRides, now), [allRides, now]);
    const savedRides = useMemo(() => allRides.filter((r) => favs[r.id]), [allRides, favs]);
    const parkSummaries = useMemo(
        () =>
            PARKS.map((p) => {
                const inPark = allRides.filter((r) => r.parkName === p.name);
                return { park: p, summary: summarize(inPark), running: inPark.filter((r) => r.isOpen).length };
            }).filter((p) => p.summary.total > 0),
        [allRides],
    );

    // `profiles` is one object the hook fills in as data arrives, so its identity
    // never changes; its size is what tells these memos to run again.
    const profileCount = Object.keys(profiles).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const insights = useMemo(() => rideInsights(rides, profiles, now), [rides, profiles, profileCount, now]);
    const pick = useMemo(() => topPick(insights), [insights]);
    const isOpen = pick !== null;
    // Rides are running but none has a number up yet: the first minutes of the day.
    const isOpening = !isOpen && rides.some((r) => r.isOpen);
    const plan = useMemo(
        () => (now && !isOpen && !freshness.feedDelayed ? planDay(rides, profiles, now, 5) : null),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [rides, profiles, profileCount, now, isOpen, freshness.feedDelayed],
    );

    // Holds space for what depends on usual waits until they arrive, or clearly aren't coming.
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        const id = setTimeout(() => setWaited(true), USUAL_PATIENCE_MS);
        return () => clearTimeout(id);
    }, []);
    const usualPending = !waited && profileCount === 0;
    const planPending = usualPending && !isOpen && !freshness.feedDelayed;

    const listHref = (query = "") => {
        const params = new URLSearchParams(query);
        if (park) params.set("park", park.slug);
        const qs = params.toString();
        return qs ? `/wait-times?${qs}` : "/wait-times";
    };

    return (
        <div className="lm-shell" style={{ paddingBottom: "clamp(32px,6vh,64px)" }}>
            <section className="lm-hero">
                <div className="lm-hero-title">
                    <h1 className="font-serif">
                        <span>Less waiting,</span>
                        <span className="text-gradient">more wonder.</span>
                    </h1>
                    <p className="lm-hero-lede">Which line to join now, and which one can wait.</p>
                </div>

                <div className="lm-hero-answer" style={{ display: "grid", gap: 8, minWidth: 0 }}>
                    {data ? (
                        <>
                            {parkSummaries.length > 1 && <ParkSwitch value={park?.slug ?? NO_PARK} onChange={setParkSlug} />}
                            {pick ? (
                                <NowSpotlight pick={pick} profiles={profiles} now={now} />
                            ) : freshness.feedDelayed ? (
                                <SpotlightMessage title="Waiting on the park">
                                    Live numbers are delayed, so nothing is shown as current. They&apos;ll reappear here as soon as fresh readings arrive.
                                </SpotlightMessage>
                            ) : isOpening ? (
                                <SpotlightMessage title="Rides are opening">
                                    No waits are posted yet. The first suggestion appears here as soon as the signs go up.
                                </SpotlightMessage>
                            ) : (
                                <PlanSpotlight plan={plan} pending={planPending} parkLabel={park?.label ?? null} profiles={profiles} />
                            )}
                            <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
                        </>
                    ) : isLoading ? (
                        <div className="lm-skeleton" style={{ height: 400, borderRadius: 22 }} role="status" aria-label="Loading wait times" />
                    ) : (
                        <Notice title="Wait times are unavailable" action={<button type="button" className="lm-btn lm-btn-gold" onClick={() => refresh()}>Try again</button>}>
                            {plainError(error)} This is usually brief.
                        </Notice>
                    )}
                </div>

                <div className="lm-hero-actions">
                    <Link href={listHref()} className="lm-btn lm-btn-gold" style={{ minHeight: 52, padding: "13px 26px", fontSize: 16 }}>
                        {isOpen ? "See every wait time" : "Browse all rides"}
                    </Link>
                </div>
            </section>

            {data && (
                <div className="lm-stack">
                    {savedRides.length > 0 && (
                        <Panel title="Your saved rides" href="/wait-times?show=saved" linkLabel="All saved" icon={<HeartIcon filled size={17} />}>
                            <div style={{ display: "grid", gap: 7, gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,300px),1fr))" }}>
                                {savedRides.map((ride) => {
                                    const insight = insights.find((i) => i.ride.id === ride.id);
                                    const verdict = insight?.verdict;
                                    return <RideRow key={ride.id} ride={ride} note={verdict && verdict.kind !== "typical" ? verdict.short : undefined} noteColor={verdict?.color} />;
                                })}
                            </div>
                        </Panel>
                    )}

                    {isOpen && (
                        <div className="lm-stack lm-columns">
                            <Panel title="Shortest waits" href={listHref("sort=short")} linkLabel="All, shortest first">
                                <Rows>{shortestPicks(rides, 4).map((ride) => <RideRow key={ride.id} ride={ride} />)}</Rows>
                            </Panel>
                            <UnderUsualPanel insights={insights} href={listHref("sort=usual")} />
                            <TimingPanel insights={insights} />
                            {usualPending && <><div className="lm-skeleton lm-panel-pending" aria-hidden="true" /><div className="lm-skeleton lm-panel-pending" aria-hidden="true" /></>}
                        </div>
                    )}

                    {planPending && <div className="lm-skeleton lm-plan-pending" style={{ borderRadius: 22 }} aria-hidden="true" />}
                    {plan && (plan.early.length > 1 || plan.late.length > 0) && <PlanLists plan={plan} />}

                    {isOpen && <ParkPulse summaries={parkSummaries} />}

                    <NumbersLegend />
                </div>
            )}
        </div>
    );
}

function ParkSwitch({ value, onChange }: { value: string; onChange: (slug: string) => void }) {
    const options = [{ slug: NO_PARK, label: "Both" }, ...PARKS];
    return (
        <div className="lm-seg-group lm-park-switch" role="group" aria-label="Which park are you in?">
            {options.map((o) => (
                <button key={o.slug} type="button" className="lm-seg" aria-pressed={value === o.slug} onClick={() => onChange(o.slug)}>
                    {o.label}
                </button>
            ))}
        </div>
    );
}

/** Heading, ride name and big number shared by the "now" and "plan" spotlights. */
function SpotlightHead({ title, ride, wait, unit }: { title: string; ride: RideVM; wait: number; unit: string }) {
    return (
        <>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--gold-2)" }}>{title}</h2>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, marginTop: 6 }}>
                <div style={{ minWidth: 0 }}>
                    <h3 className="font-serif" style={{ margin: 0, fontWeight: 700, fontSize: "clamp(27px,3vw,34px)", lineHeight: 1.05, color: "var(--ink)" }}>
                        <Link href={`/wait-times/${ride.id}`} className="lm-stretch">{ride.name}</Link>
                    </h3>
                    <ParkName ride={ride} style={{ marginTop: 5, fontSize: 13.5 }} />
                </div>
                <div style={{ flex: "none", textAlign: "right", lineHeight: 1 }}>
                    <div style={{ fontWeight: 800, fontSize: 54, letterSpacing: "-1px", color: waitColor(wait), fontVariantNumeric: "tabular-nums" }}>{wait}</div>
                    <div style={{ marginTop: 4, fontSize: 13, fontWeight: 600, color: "var(--ink-3)" }}>{unit}</div>
                </div>
            </div>
        </>
    );
}

function pickReason(pick: TopPick): string {
    const under = pick.under ? `${Math.abs(pick.verdict!.delta)} min under its usual ${pick.verdict!.usual} for this hour` : "";
    const climb = pick.climbing ? `likely to reach about ${pick.advice!.wait} min by ${formatParkTimeRounded(new Date(pick.advice!.at!))}` : "";
    if (under && climb) return `${under}, and ${climb}.`;
    if (under) return `${under}.`;
    if (climb) return `${climb[0].toUpperCase()}${climb.slice(1)}.`;
    if (pick.advice?.kind === "wait") return "The shortest line running, though it should ease later.";
    return pick.wait <= 10 ? "Next to no line right now." : "One of the shortest waits right now.";
}

function NowSpotlight({ pick, profiles, now }: { pick: TopPick; profiles: TypicalProfiles; now: Date | null }) {
    const profile = profiles[pick.ride.id];
    const usualNow = now ? typicalAt(profile, now) : null;
    return (
        <article className="lm-panel lm-lift lm-spotlight">
            <SpotlightHead title="Ride this next" ride={pick.ride} wait={pick.wait} unit="min posted" />
            <p style={{ margin: "10px 0 14px", fontSize: 15.5, lineHeight: 1.45, textWrap: "pretty", color: "var(--ink)" }}>{pickReason(pick)}</p>
            <div style={{ marginTop: "auto" }}>
                <UsualDayStrip
                    profile={profile}
                    weekday={now ? parkDayOf(now).weekday : 0}
                    marker={now && usualNow ? { minuteOfDay: pacificParts(now).minuteOfDay, wait: pick.wait, label: "Now" } : null}
                />
                <p style={{ margin: "4px 0 0", minHeight: 18, fontSize: 12.5, color: "var(--ink-3)" }}>{usualNow && "Shaded: this ride's usual day."}</p>
            </div>
        </article>
    );
}

function dayName(plan: DayPlan): string {
    return plan.isToday ? "today" : weekdayName(plan.weekday);
}

function PlanSpotlight({ plan, pending, parkLabel, profiles }: { plan: DayPlan | null; pending: boolean; parkLabel: string | null; profiles: TypicalProfiles }) {
    const stop = plan?.early[0];
    const resting = `${parkLabel ?? "The park"} is resting`;
    if (!plan || !stop) {
        return (
            <SpotlightMessage title={resting} className={pending ? "lm-spotlight-plan" : ""}>
                No ride is posting a wait right now. {pending ? "Working out the best first stops from the usual waits…" : "Open any ride to see how its line usually runs through the day."}
            </SpotlightMessage>
        );
    }
    return (
        <article className="lm-panel lm-lift lm-spotlight lm-spotlight-plan">
            <p style={{ margin: "0 0 12px", paddingBottom: 12, borderBottom: "1px solid var(--line-2)", fontSize: 14.5, lineHeight: 1.45, color: "var(--ink-2)" }}>
                {resting}. Rides usually start posting waits around {formatMinuteOfDay(plan.opensAt)}.
            </p>
            <SpotlightHead title={`First stop ${dayName(plan)}`} ride={stop.ride} wait={stop.wait} unit="min usually" />
            <p style={{ margin: "10px 0 14px", fontSize: 15.5, lineHeight: 1.45, textWrap: "pretty", color: "var(--ink)" }}>
                Short at opening, then about {stop.peakWait} min by {formatMinuteOfDay(Math.floor(stop.peakAt / 30) * 30)}.
            </p>
            <div style={{ marginTop: "auto" }}>
                <UsualDayStrip profile={profiles[stop.ride.id]} weekday={plan.weekday} marker={{ minuteOfDay: stop.at, wait: stop.wait, label: formatMinuteOfDay(stop.at) }} />
            </div>
        </article>
    );
}

function SpotlightMessage({ title, className = "", children }: { title: string; className?: string; children: React.ReactNode }) {
    return (
        <div className={`lm-panel lm-spotlight ${className}`} style={{ justifyContent: "center" }}>
            <h2 className="lm-h2" style={{ fontSize: 31, marginBottom: 8 }}>{title}</h2>
            <p style={{ margin: 0, maxWidth: "46ch", fontSize: 15.5, lineHeight: 1.6, color: "var(--ink-2)" }}>{children}</p>
        </div>
    );
}

interface PanelProps {
    title: string;
    href?: string;
    linkLabel?: string;
    icon?: React.ReactNode;
    intro?: string;
    children: React.ReactNode;
}

function Panel({ title, href, linkLabel, icon, intro, children }: PanelProps) {
    return (
        <section className="lm-panel" style={{ padding: "clamp(14px,1.8vw,20px) clamp(14px,2vw,22px) clamp(16px,2vw,22px)", minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0 12px", minHeight: 44, marginBottom: intro ? 0 : 8 }}>
                <h2 className="lm-h2" style={{ display: "flex", alignItems: "center", gap: 9 }}>{icon}{title}</h2>
                {href && <Link href={href} className="lm-link lm-link-tap">{linkLabel}</Link>}
            </div>
            {intro && <p style={{ margin: "0 0 14px", fontSize: 14.5, lineHeight: 1.5, color: "var(--ink-2)" }}>{intro}</p>}
            {children}
        </section>
    );
}

function Rows({ children }: { children: React.ReactNode }) {
    return <div style={{ display: "grid", gap: 7 }}>{children}</div>;
}

function ParkName({ ride, style }: { ride: RideVM; style?: React.CSSProperties }) {
    return (
        <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, color: "var(--ink-3)", ...style }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: ride.hue, flex: "none" }} />
            {ride.parkLabel}
        </div>
    );
}

interface RideRowProps {
    ride: RideVM;
    note?: string;
    noteColor?: string;
    /** Show this wait (a usual one, for planning) instead of the live reading. */
    usual?: number;
}

function RideRow({ ride, note, noteColor = "var(--ink-2)", usual }: RideRowProps) {
    const wait = usual ?? (ride.isOpen ? ride.waitTime : null);
    const status = statusMeta(ride.status, ride.waitTime, { stale: ride.isStale });
    return (
        <Link href={`/wait-times/${ride.id}`} className="lm-row lm-row-link">
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3 }}>{ride.name}</div>
                {note ? <div style={{ marginTop: 1, fontSize: 13, lineHeight: 1.35, fontWeight: 600, color: noteColor }}>{note}</div> : <ParkName ride={ride} style={{ marginTop: 1 }} />}
            </div>
            {wait !== null ? (
                <div style={{ flex: "none", whiteSpace: "nowrap" }}>
                    <span style={{ fontWeight: 800, fontSize: 23, color: waitColor(wait), fontVariantNumeric: "tabular-nums" }}>{wait}</span>
                    <span style={{ fontSize: 12.5, color: "var(--ink-3)", marginLeft: 3 }}>min</span>
                </div>
            ) : (
                <span style={{ flex: "none", fontSize: 13, fontWeight: 700, color: ride.isOpen ? "var(--ink-3)" : status.color }}>{ride.isOpen ? "No wait posted" : status.label}</span>
            )}
        </Link>
    );
}

function UnderUsualPanel({ insights, href }: { insights: Parameters<typeof underUsual>[0]; href: string }) {
    const list = underUsual(insights);
    if (list.length === 0) return null;
    return (
        <Panel title="Quieter than usual" href={href} linkLabel="Compare all">
            <Rows>
                {list.map(({ ride, verdict }) => (
                    <RideRow key={ride.id} ride={ride} note={`${Math.abs(verdict.delta)} min under its usual ${verdict.usual}`} noteColor={verdict.color} />
                ))}
            </Rows>
        </Panel>
    );
}

function TimingPanel({ insights }: { insights: Parameters<typeof worthTiming>[0] }) {
    const list = worthTiming(insights);
    if (list.length === 0) return null;
    return (
        <Panel title="Worth timing" href="/how-it-works#timing" linkLabel="About these">
            <Rows>
                {list.map(({ ride, advice }) => {
                    const when = formatParkTimeRounded(new Date(advice.at));
                    return advice.kind === "go" ? (
                        <RideRow key={ride.id} ride={ride} note={`Go now: about ${advice.wait} min by ${when}`} noteColor="var(--gold-2)" />
                    ) : (
                        <RideRow key={ride.id} ride={ride} note={`Better later: about ${advice.wait} min around ${when}`} noteColor="var(--open)" />
                    );
                })}
            </Rows>
        </Panel>
    );
}

function PlanLists({ plan }: { plan: DayPlan }) {
    // The first early stop is already in the spotlight.
    const early = plan.early.slice(1);
    const slot = (minute: number) => formatMinuteOfDay(Math.floor(minute / 30) * 30);
    const row = (s: PlanStop, note: string) => <RideRow key={s.ride.id} ride={s.ride} usual={s.wait} note={note} />;
    return (
        <div className="lm-stack lm-columns">
            {early.length > 0 && (
                <Panel title="Also ride early" intro="Usual waits at opening. These lines build the most as the day goes on.">
                    <Rows>{early.map((s) => row(s, `Usually about ${s.peakWait} min by ${slot(s.peakAt)}`))}</Rows>
                </Panel>
            )}
            {plan.late.length > 0 && (
                <Panel title="Leave for the evening" intro="Usual waits late in the day, once these long lines have drained.">
                    <Rows>{plan.late.slice(0, 4).map((s) => row(s, `Around ${slot(s.at)}, down from ${s.peakWait} at ${slot(s.peakAt)}`))}</Rows>
                </Panel>
            )}
        </div>
    );
}

/** How much is running in each park, and how long the lines are on average. */
function ParkPulse({ summaries }: { summaries: { park: ParkMeta; summary: ParkSummary; running: number }[] }) {
    return (
        <Panel title="How the parks are running">
            <div style={{ display: "grid", gap: 7, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))" }}>
                {summaries.map(({ park, summary, running }) => (
                    <Link key={park.slug} href={`/wait-times?park=${park.slug}`} className="lm-row lm-row-link">
                        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: park.hue, flex: "none" }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 15 }}>{park.label}</div>
                            <div style={{ fontSize: 13, lineHeight: 1.4, color: "var(--ink-2)" }}>
                                {running} of {summary.total} rides running{summary.downCount > 0 ? `, ${summary.downCount} temporarily down` : ""}
                                {summary.busiestId && <><br />Longest: {summary.busiest}, {summary.busiestWait} min</>}
                            </div>
                        </div>
                        {summary.openCount > 0 && (
                            <div style={{ flex: "none", textAlign: "right", lineHeight: 1.15 }}>
                                <div style={{ fontWeight: 800, fontSize: 23, color: waitColor(summary.avgWait), fontVariantNumeric: "tabular-nums" }}>{summary.avgWait}</div>
                                <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>min average</div>
                            </div>
                        )}
                    </Link>
                ))}
            </div>
        </Panel>
    );
}

// The real labels with example values, so the legend looks like what it explains.
const SAMPLE_GO: RideAdvice = { kind: "go", title: "", detail: "", at: "2026-06-02T22:00:00Z", wait: 60 };

/** The three kinds of number on the site, each shown as it appears and explained. */
function NumbersLegend() {
    return (
        <Panel title="What the numbers mean" href="/how-it-works" linkLabel="How it works">
            <dl className="lm-legend lm-legend-3">
                <div>
                    <dt><span style={{ fontSize: 23, color: "var(--mod)" }}>40</span><span style={{ marginLeft: 4, fontSize: 13, color: "var(--ink-3)" }}>min</span></dt>
                    <dd>The <Link href="/how-it-works#posted" className="lm-link">posted wait</Link>: what the sign at the ride says, checked every minute while you watch.</dd>
                </div>
                <div>
                    <dt><UsualBadge verdict={{ kind: "quieter", usual: 55, delta: -15, label: "", short: "15 min under usual", color: "var(--open)" }} style={{ fontSize: 14.5 }} /></dt>
                    <dd>How that compares with <Link href="/how-it-works#usual" className="lm-link">what&apos;s usual</Link> for this ride at this hour, from the last four weeks.</dd>
                </div>
                <div>
                    <dt><OutlookLine advice={SAMPLE_GO} style={{ fontSize: 14.5 }} /></dt>
                    <dd>Where the <Link href="/how-it-works#forecast" className="lm-link">forecast</Link> expects the line to be. Shown only when timing makes a clear difference.</dd>
                </div>
            </dl>
        </Panel>
    );
}
