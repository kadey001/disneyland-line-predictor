"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useWaitTimesData } from "@/hooks/use-wait-times-data";
import { useFavorites } from "@/hooks/use-favorites";
import { useNow } from "@/hooks/use-now";
import { useTypicalProfiles } from "@/hooks/use-typical";
import { buildRideList, feedFreshness, shortestPicks, summarize, type RideVM } from "@/lib/ride-list";
import { PARKS } from "@/lib/parks";
import { rideOutlook, typicalAt, usualVerdict, type RideAdvice, type UsualVerdict } from "@/lib/typical";
import { formatParkTimeRounded } from "@/lib/pacific-time";
import { statusMeta, waitColor } from "@/lib/wait-format";
import type { WaitTimesResponse } from "@/lib/types";
import { HeartIcon, LiveStatus, SparkleIcon } from "@/components/bits";

interface HomeClientProps {
    initialData: WaitTimesResponse | null;
}

const ICON: React.CSSProperties = { stroke: "currentColor", fill: "none", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };

const FEATURES = [
    {
        title: "Live Wait Times",
        text: "Posted waits for every tracked attraction, refreshed every minute while you watch.",
        icon: (
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={ICON}>
                <circle cx="12" cy="12" r="9" />
                <polyline points="12 7 12 12 16 14" />
            </svg>
        ),
    },
    {
        title: "Is That Normal?",
        text: "Every wait is compared with what’s usual for that ride at this hour, so 40 minutes means something.",
        icon: (
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={ICON}>
                <path d="M3 17c3-8 6-8 9 0s6 8 9 0" />
                <line x1="3" y1="12" x2="21" y2="12" strokeDasharray="2 4" />
            </svg>
        ),
    },
    {
        title: "What’s Ahead",
        text: "A forecast for the next few hours tells you whether to ride now or come back later.",
        icon: (
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={ICON}>
                <polyline points="3 17 9 11 13 15 21 6" />
                <polyline points="15 6 21 6 21 12" />
            </svg>
        ),
    },
];

const SHELL: React.CSSProperties = { width: "min(1180px,100%)", margin: "0 auto", padding: "0 clamp(16px,3vw,30px)" };

export default function HomeClient({ initialData }: HomeClientProps) {
    const { data, error, isRefreshing, refresh } = useWaitTimesData({ initialData });
    const now = useNow();
    const profiles = useTypicalProfiles();
    const { favs } = useFavorites();

    const rides = useMemo(() => buildRideList(data, now), [data, now]);
    const picks = useMemo(() => shortestPicks(rides, 4), [rides]);
    const summary = useMemo(() => summarize(rides), [rides]);
    const freshness = useMemo(() => feedFreshness(rides, now), [rides, now]);
    const savedRides = useMemo(() => rides.filter((r) => favs[r.id]), [rides, favs]);

    // Rides running well under their usual wait for this hour: the real bargains.
    const bargains = useMemo(() => {
        if (!now) return [];
        const out: { ride: RideVM; verdict: UsualVerdict }[] = [];
        for (const ride of rides) {
            if (!ride.isOpen) continue;
            const verdict = usualVerdict(ride.waitTime, typicalAt(profiles[ride.id], now));
            if (verdict?.kind === "quieter") out.push({ ride, verdict });
        }
        return out.sort((a, b) => a.verdict.delta - b.verdict.delta).slice(0, 4);
    }, [rides, profiles, now]);

    // Rides where the forecast says timing matters: about to climb, or clearly
    // shorter later. Biggest swings first.
    const timing = useMemo(() => {
        if (!now) return [];
        const out: { ride: RideVM; advice: RideAdvice; swing: number }[] = [];
        for (const ride of rides) {
            if (!ride.isOpen || ride.waitTime === null) continue;
            const advice = rideOutlook(profiles[ride.id], now, ride.waitTime, ride.history);
            if (!advice || advice.kind === "steady" || advice.wait === undefined || !advice.at) continue;
            out.push({ ride, advice, swing: Math.abs(advice.wait - ride.waitTime) });
        }
        return out.sort((a, b) => b.swing - a.swing).slice(0, 4);
    }, [rides, profiles, now]);

    const parkSummaries = useMemo(
        () => PARKS.map((park) => ({ park, summary: summarize(rides.filter((r) => r.parkName === park.name)) })).filter((p) => p.summary.total > 0),
        [rides],
    );

    const peekHref = summary.busiestId ? `/wait-times/${summary.busiestId}` : "/wait-times";
    const parkOpen = summary.openCount > 0;

    return (
        <div style={{ position: "relative", paddingBottom: "clamp(28px,5vh,56px)" }}>
            <section style={{ ...SHELL, paddingTop: "clamp(38px,7vh,82px)", paddingBottom: "clamp(26px,4vh,40px)", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
                <h1 className="font-serif" style={{ fontWeight: 700, fontSize: "clamp(43px,8vw,88px)", lineHeight: 1.04, letterSpacing: "-0.5px", margin: 0 }}>
                    <span style={{ color: "var(--ink)" }}>Less waiting,</span>
                    <br />
                    <span className="text-gradient" style={{ filter: "drop-shadow(0 2px 18px var(--glow))" }}>more wonder.</span>
                </h1>

                <p style={{ maxWidth: 600, margin: "clamp(22px,3.4vh,32px) auto 0", fontSize: "clamp(15.5px,1.7vw,18.5px)", lineHeight: 1.6, color: "var(--ink-2)", textWrap: "pretty" }}>
                    Live wait times, what&apos;s normal for this hour, and where each line is heading — for every ride in the park. Spend your day on the attractions, not in the queue.
                </p>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 13, justifyContent: "center", marginTop: "clamp(26px,3.4vh,36px)" }}>
                    <Link href="/wait-times" className="lm-btn lm-btn-gold" style={{ minHeight: 52, padding: "15px 26px", fontSize: 16 }}>
                        Explore wait times
                        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" style={{ ...ICON, strokeWidth: 2.4 }}>
                            <line x1="5" y1="12" x2="18" y2="12" />
                            <polyline points="12 5 19 12 12 19" />
                        </svg>
                    </Link>
                    <Link href={peekHref} className="lm-btn" style={{ minHeight: 52, padding: "15px 24px", fontSize: 15.5 }}>
                        {summary.busiestId ? "See the busiest ride" : "Peek at a ride"}
                    </Link>
                </div>

                {data && (
                    <div style={{ marginTop: "clamp(20px,3vh,28px)" }}>
                        <LiveStatus latest={freshness.latest} now={now} feedDelayed={freshness.feedDelayed} resting={freshness.resting} error={error} isRefreshing={isRefreshing} onRefresh={refresh} />
                    </div>
                )}
            </section>

            <section style={SHELL} aria-label="Right now at the park">
                {!data ? (
                    <div className="lm-skeleton" style={{ height: 260, borderRadius: 22 }} aria-hidden="true" />
                ) : parkOpen ? (
                    <div style={{ display: "grid", gap: "clamp(12px,1.6vw,18px)", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", alignItems: "start" }}>
                        <PickList title="Shortest waits right now" href="/wait-times?sort=short">
                            {picks.map((ride, i) => (
                                <PickRow key={ride.id} ride={ride} rank={i + 1} />
                            ))}
                        </PickList>
                        {bargains.length > 0 ? (
                            <PickList title="Quieter than usual right now" href="/wait-times?sort=usual">
                                {bargains.map(({ ride, verdict }, i) => (
                                    <PickRow key={ride.id} ride={ride} rank={i + 1} note={`${Math.abs(verdict.delta)} min under its usual ${verdict.usual}`} />
                                ))}
                            </PickList>
                        ) : (
                            <ParkPulse summaries={parkSummaries} busiest={summary.busiest} busiestId={summary.busiestId} busiestWait={summary.busiestWait} />
                        )}
                        {timing.length > 0 && (
                            <PickList title="Worth timing" href="/wait-times">
                                {timing.map(({ ride, advice }) => {
                                    const when = formatParkTimeRounded(new Date(advice.at!));
                                    return advice.kind === "go" ? (
                                        <PickRow key={ride.id} ride={ride} note={`Go now · about ${advice.wait} min by ${when}`} noteColor="var(--gold-2)" />
                                    ) : (
                                        <PickRow key={ride.id} ride={ride} note={`Shorter around ${when} · about ${advice.wait} min`} />
                                    );
                                })}
                            </PickList>
                        )}
                    </div>
                ) : (
                    <div className="lm-panel" style={{ padding: "clamp(22px,3vw,32px)", textAlign: "center" }}>
                        <div style={{ display: "inline-flex", marginBottom: 10 }}><SparkleIcon size={26} glow /></div>
                        <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 28, margin: "0 0 6px", color: "var(--ink)" }}>
                            {freshness.feedDelayed ? "Waiting on the park" : "The park is resting"}
                        </h2>
                        <p style={{ margin: "0 auto", maxWidth: 520, fontSize: 15.5, lineHeight: 1.6, color: "var(--ink-2)" }}>
                            {freshness.feedDelayed
                                ? "Live numbers are delayed at the moment, so nothing is shown as current. They’ll reappear here as soon as fresh readings arrive."
                                : "No ride is posting a wait right now. Open any attraction to see how its line usually runs through the day and plan your first stops."}
                        </p>
                        <div style={{ marginTop: 18 }}>
                            <Link href="/wait-times" className="lm-btn">Browse attractions</Link>
                        </div>
                    </div>
                )}

                {parkOpen && bargains.length > 0 && (
                    <div style={{ marginTop: "clamp(12px,1.6vw,18px)" }}>
                        <ParkPulse summaries={parkSummaries} busiest={summary.busiest} busiestId={summary.busiestId} busiestWait={summary.busiestWait} wide />
                    </div>
                )}

                {savedRides.length > 0 && (
                    <div className="lm-panel" style={{ marginTop: "clamp(12px,1.6vw,18px)", padding: "clamp(18px,2.4vw,24px)" }}>
                        <CardHeader title="Your saved rides" href="/wait-times?show=saved" icon={<HeartIcon filled size={15} />} />
                        <div style={{ display: "grid", gap: 7, gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,300px),1fr))" }}>
                            {savedRides.map((ride) => (
                                <PickRow key={ride.id} ride={ride} />
                            ))}
                        </div>
                    </div>
                )}
            </section>

            <section style={{ ...SHELL, marginTop: "clamp(28px,5vh,52px)" }} aria-label="What Line Magic does">
                <div style={{ display: "grid", gap: "clamp(12px,1.6vw,18px)", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,240px),1fr))" }}>
                    {FEATURES.map((f) => (
                        <div key={f.title} className="lm-panel" style={{ display: "flex", flexDirection: "column", gap: 11, padding: "clamp(18px,2vw,24px)", borderRadius: 20 }}>
                            <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 46, height: 46, borderRadius: 14, background: "var(--glow)", border: "1px solid var(--line)", color: "var(--gold-2)" }}>
                                {f.icon}
                            </span>
                            <h2 className="font-serif" style={{ fontWeight: 700, fontSize: 23, margin: "2px 0 0", color: "var(--ink)" }}>{f.title}</h2>
                            <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.55, color: "var(--ink-2)" }}>{f.text}</p>
                        </div>
                    ))}
                </div>
            </section>
        </div>
    );
}

function CardHeader({ title, href, icon }: { title: string; href: string; icon?: React.ReactNode }) {
    return (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
            <h2 style={{ display: "flex", alignItems: "center", gap: 9, margin: 0, fontWeight: 800, fontSize: 13, letterSpacing: ".6px", textTransform: "uppercase", color: "var(--ink-2)" }}>
                {icon ?? <SparkleIcon size={16} glow />}
                {title}
            </h2>
            <Link href={href} style={{ fontSize: 12.5, color: "var(--ink-2)", fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", padding: "4px 2px", borderRadius: 6 }}>See all →</Link>
        </div>
    );
}

function PickList({ title, href, children }: { title: string; href: string; children: React.ReactNode }) {
    return (
        <div className="lm-panel" style={{ textAlign: "left", padding: "clamp(18px,2.4vw,24px)" }}>
            <CardHeader title={title} href={href} />
            <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>{children}</div>
        </div>
    );
}

function PickRow({ ride, rank, note, noteColor = "var(--open)" }: { ride: RideVM; rank?: number; note?: string; noteColor?: string }) {
    const live = ride.isOpen && ride.waitTime !== null;
    const status = statusMeta(ride.status, ride.waitTime, { stale: ride.isStale });
    return (
        <Link
            href={`/wait-times/${ride.id}`}
            className="lm-row-link"
            style={{ display: "flex", alignItems: "center", gap: 13, padding: "11px 12px", borderRadius: 14, textDecoration: "none", background: "var(--card-2)" }}
        >
            {rank !== undefined && (
                <span aria-hidden="true" style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, borderRadius: "50%", background: "var(--glow)", color: "var(--gold-2)", fontWeight: 800, fontSize: 13, flex: "none" }}>{rank}</span>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{ride.name}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: note ? noteColor : "var(--ink-3)", fontWeight: note ? 600 : 400 }}>
                    <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: ride.hue, flex: "none" }} />
                    <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{note ?? ride.parkLabel}</span>
                </div>
            </div>
            <div style={{ textAlign: "right", flex: "none" }}>
                {live ? (
                    <>
                        <span style={{ fontWeight: 800, fontSize: 21, color: waitColor(ride.waitTime), fontVariantNumeric: "tabular-nums" }}>{ride.waitTime}</span>
                        <span style={{ fontSize: 12, color: "var(--ink-3)", marginLeft: 3 }}>min</span>
                    </>
                ) : (
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: status.color }}>{status.label}</span>
                )}
            </div>
        </Link>
    );
}

interface ParkPulseProps {
    summaries: { park: (typeof PARKS)[number]; summary: ReturnType<typeof summarize> }[];
    busiest: string;
    busiestId: string | null;
    busiestWait: number | null;
    wide?: boolean;
}

/** Per-park snapshot: how much is running and how long the lines are on average. */
function ParkPulse({ summaries, busiest, busiestId, busiestWait, wide = false }: ParkPulseProps) {
    return (
        <div className="lm-panel" style={{ textAlign: "left", padding: "clamp(18px,2.4vw,24px)" }}>
            <CardHeader title="Park pulse" href="/wait-times" />
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: wide ? "repeat(auto-fit,minmax(min(100%,260px),1fr))" : "1fr" }}>
                {summaries.map(({ park, summary }) => (
                    <Link key={park.slug} href={`/wait-times?park=${park.slug}`} className="lm-row-link" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 14, background: "var(--card-2)", textDecoration: "none" }}>
                        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: park.hue, flex: "none" }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 15, color: "var(--ink)" }}>{park.label}</div>
                            <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                                {summary.openCount} of {summary.total} running{summary.downCount > 0 ? ` · ${summary.downCount} temporarily down` : ""}
                            </div>
                        </div>
                        <div style={{ textAlign: "right", flex: "none" }}>
                            <span style={{ fontWeight: 800, fontSize: 21, color: summary.openCount ? waitColor(summary.avgWait) : "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>{summary.openCount ? summary.avgWait : "—"}</span>
                            {summary.openCount > 0 && <span style={{ fontSize: 12, color: "var(--ink-3)", marginLeft: 3 }}>min avg</span>}
                        </div>
                    </Link>
                ))}
                {busiestId && (
                    <Link href={`/wait-times/${busiestId}`} className="lm-row-link" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 14, background: "var(--card-2)", textDecoration: "none" }}>
                        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--busy)", flex: "none" }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 15, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{busiest}</div>
                            <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>Longest line right now</div>
                        </div>
                        <div style={{ textAlign: "right", flex: "none" }}>
                            <span style={{ fontWeight: 800, fontSize: 21, color: waitColor(busiestWait), fontVariantNumeric: "tabular-nums" }}>{busiestWait}</span>
                            <span style={{ fontSize: 12, color: "var(--ink-3)", marginLeft: 3 }}>min</span>
                        </div>
                    </Link>
                )}
            </div>
        </div>
    );
}
