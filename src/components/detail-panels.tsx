"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowIcon } from "@/components/bits";
import { formatMinuteOfDay, formatParkTime, formatParkTimeRounded } from "@/lib/pacific-time";
import { getParkMeta } from "@/lib/parks";
import { firstHourRange, formatWaitRange, type HourAhead, type OpeningInfo } from "@/lib/ride-detail";
import type { RideVM } from "@/lib/ride-list";
import { roundToPostedStep, typicalDaySummary, type DayType, type RideAdvice, type TypicalCell, type TypicalProfile, type UsualVerdict } from "@/lib/typical";
import { waitColor, type MeasuredMeta, type StatusMeta, type TrendInfo } from "@/lib/wait-format";

export const DAY_TYPE_LABEL: Record<DayType, string> = { weekday: "Mon–Thu", weekend: "Fri–Sun" };

const hour = (t: number) => formatParkTime(new Date(t)).replace(":00", "");

// ---------------------------------------------------------------------------
// The answer: what's posted, is that normal, and should you go now?
// ---------------------------------------------------------------------------

interface DecisionPanelProps {
    wait: number;
    usual: TypicalCell | null;
    verdict: UsualVerdict | null;
    trend: TrendInfo | null;
    measured: MeasuredMeta | null;
    advice: RideAdvice | null;
    hours: HourAhead[];
    opening: OpeningInfo | null;
    /** The clock or the usual-wait profile hasn't arrived yet: hold its place. */
    pending: boolean;
    /** One line on where the forecast comes from. */
    source: string;
}

export function DecisionPanel({ wait, usual, verdict, trend, measured, advice, hours, opening, pending, source }: DecisionPanelProps) {
    return (
        <div className="lm-panel ld-panel ld-decision">
            <div className="ld-now-block">
                <div className="lm-eyebrow">Posted wait now</div>
                <p className="ld-wait">
                    <span className="ld-wait-num" style={{ color: waitColor(wait) }}>{wait}</span>
                    <span className="ld-wait-unit">min</span>
                </p>
                <div className="ld-verdict">
                    {verdict && usual ? (
                        <>
                            <p>
                                {verdict.kind !== "typical" && <ArrowIcon rot={verdict.kind === "quieter" ? 180 : 0} color={verdict.color} size={14} />}
                                <b style={{ color: verdict.kind === "typical" ? "var(--ink)" : verdict.color }}>{verdict.label}</b>
                            </p>
                            <p>Usual: {formatWaitRange(usual.p25, usual.p75)}</p>
                            <UsualMeter wait={wait} usual={usual} />
                        </>
                    ) : pending ? (
                        <div className="lm-skeleton" aria-hidden="true" style={{ height: 87 }} />
                    ) : (
                        <p>Not enough history yet to say what’s usual at this hour.</p>
                    )}
                </div>
                <p className="ld-trend">
                    {!trend ? (pending ? "\u00a0" : "Too soon to say which way it’s moving") : trend.dir === "flat" ? "Steady over the last half hour" : `${Math.abs(trend.delta)} min ${trend.dir === "up" ? "longer" : "shorter"} than half an hour ago`}
                </p>
                {measured && (
                    <p className="ld-trend">Guests measured <b>{measured.value} min</b> · {measured.label}</p>
                )}
            </div>
            <div className="ld-advice">
                {pending && !advice ? (
                    <div role="status">
                        <span className="sr-only">Working out where this line is heading…</span>
                        <div className="lm-skeleton" style={{ height: 30, width: "60%", marginBottom: 10 }} />
                        <div className="lm-skeleton" style={{ height: 44, marginBottom: 14 }} />
                        <div className="lm-skeleton" style={{ height: 88 }} />
                    </div>
                ) : (
                    <Advice advice={advice} hours={hours} opening={opening} source={source} />
                )}
            </div>
        </div>
    );
}

/** Where the live wait sits against the usual range, on one scale. The words beside it say the same. */
function UsualMeter({ wait, usual }: { wait: number; usual: TypicalCell }) {
    const max = Math.max(wait, usual.p75, 20) * 1.15;
    const pct = (v: number) => `${((v / max) * 100).toFixed(1)}%`;
    return (
        <div className="ld-meter" aria-hidden="true">
            <span className="ld-meter-band" style={{ left: pct(usual.p25), width: pct(Math.max(usual.p75 - usual.p25, max * 0.02)) }} />
            <span className="ld-meter-dot" style={{ left: pct(wait), background: waitColor(wait) }} />
            <span className="ld-meter-label" style={{ left: pct((usual.p25 + usual.p75) / 2) }}>usual</span>
        </div>
    );
}

/** A "come back later" this close to the ride's usual last wait gets a caution instead of a time. */
const CLOSE_MARGIN_MS = 60 * 60_000;

function Advice({ advice, hours, opening, source }: { advice: RideAdvice | null; hours: HourAhead[]; opening: OpeningInfo | null; source: string }) {
    const closes = opening ? formatMinuteOfDay(opening.closesAt) : null;
    if (!advice) {
        const late = opening?.phase === "during" || opening?.phase === "after";
        return (
            <>
                <h2 className="ld-headline">{late ? "Near the end of its day" : "No forecast right now"}</h2>
                <p>{late ? `It usually stops posting waits around ${closes}, so don’t count on a later window.` : "There isn’t enough recent history to say where this line is heading."}</p>
            </>
        );
    }

    const when = advice.at ? formatParkTimeRounded(new Date(advice.at)).replace(":00", "") : null;
    let title = advice.title;
    let detail = advice.detail;
    if (advice.kind === "wait" && when) {
        // Lines really do ease late, but an exact time there would send someone to a closed ride.
        const late = !!opening && opening.closesAtMs - Date.parse(advice.at as string) <= CLOSE_MARGIN_MS;
        title = late ? "Better toward closing" : `Better around ${when}`;
        if (late) detail += ` It usually closes around ${closes}, so leave some margin.`;
    } else if (advice.kind === "go" && when) {
        detail = `The line will likely build to about ${advice.wait} min by ${when}.`;
    }

    return (
        <>
            <h2 className="ld-headline">
                <ArrowIcon rot={advice.kind === "wait" ? 180 : advice.kind === "go" ? 0 : 90} color={advice.kind === "wait" ? "var(--open)" : advice.kind === "go" ? "var(--busy)" : "var(--ink-2)"} size={17} />
                {title}
            </h2>
            <p>{detail}</p>
            {hours.length > 0 && (
                <>
                    <h3 className="lm-eyebrow ld-hours-title">Expected wait</h3>
                    <ol className="ld-hours">
                        {hours.map((h) => (
                            <li key={h.t}>
                                <span className="ld-hours-time">{hour(h.t)}</span>
                                <span className="ld-hours-wait"><span aria-hidden="true">~</span><span className="sr-only">about </span>{h.wait}<span className="sr-only"> minutes, likely between </span></span>
                                <span className="ld-hours-range">{h.lower}–{h.upper}</span>
                            </li>
                        ))}
                    </ol>
                    <p className="ld-note">{source}</p>
                </>
            )}
        </>
    );
}

// ---------------------------------------------------------------------------
// Not running
// ---------------------------------------------------------------------------

export function OfflinePanel({ status, title, message, facts, pending }: { status: StatusMeta; title: string; message: string; facts: { label: string; value: string }[]; pending: boolean }) {
    return (
        <div className="lm-panel ld-panel ld-offline">
            <span className="ld-offline-icon" style={{ background: status.bg, color: status.color }}>
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="ld-stroke">
                    <circle cx="12" cy="12" r="9" />
                    <polyline points="12 7 12 12.5 15.5 14.5" />
                </svg>
            </span>
            <div className="ld-offline-body">
                <h2 className="ld-headline">{title}</h2>
                <p data-kind={status.kind}>{message}</p>
                {facts.length === 0 && pending && <div className="lm-skeleton ld-facts" aria-hidden="true" style={{ height: 45 }} />}
                {facts.length > 0 && (
                    <dl className="ld-facts">
                        {facts.map((f) => (
                            <div key={f.label}>
                                <dt>{f.label}</dt>
                                <dd>{f.value}</dd>
                            </div>
                        ))}
                    </dl>
                )}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Somewhere else to go
// ---------------------------------------------------------------------------

export function NearbyRides({ rides, ride, live }: { rides: RideVM[]; ride: RideVM; live: boolean }) {
    if (rides.length === 0) return null;
    const slug = getParkMeta(ride.parkName)?.slug;
    return (
        <div className="lm-panel ld-panel">
            <h2 className="ld-title">{live ? "Shorter lines right now" : "Running right now"}</h2>
            <p className="ld-sub">{live ? `The shortest in ${ride.parkLabel}, at least 10 min less than here.` : `The shortest waits in ${ride.parkLabel}.`}</p>
            <ul className="ld-nearby">
                {rides.map((r) => (
                    <li key={r.id}>
                        <Link href={`/wait-times/${r.id}`}>
                            <span className="ld-nearby-name">{r.name}</span>
                            <span className="ld-nearby-wait"><b style={{ color: waitColor(r.waitTime) }}>{r.waitTime}</b> min</span>
                        </Link>
                    </li>
                ))}
            </ul>
            <Link href={slug ? `/wait-times?park=${slug}&open=1` : "/wait-times?open=1"} className="ld-more">See everything open in {ride.parkLabel}</Link>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Today so far
// ---------------------------------------------------------------------------

export function Stat({ label, children, note }: { label: string; children: ReactNode; note: string }) {
    return (
        <div>
            <dt>{label}</dt>
            <dd>
                <span className="ld-stat-value">{children}</span>
                <span className="ld-stat-note">{note}</span>
            </dd>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Planning another day
// ---------------------------------------------------------------------------

/** A usual day for both kinds of day — the planning view, shown even when the ride is closed. */
export function UsualDayPanel({ profile, todayType }: { profile: TypicalProfile | null; todayType: DayType | null }) {
    if (!profile) return null;
    // Any weekday index of each type will do: Tuesday (2) and Saturday (6).
    const columns = ([["weekday", 2], ["weekend", 6]] as const).flatMap(([type, weekday]) => {
        const summary = typicalDaySummary(profile, weekday);
        return summary ? [{ type, summary, first: firstHourRange(profile[type], summary.opensAt) }] : [];
    });
    if (columns.length === 0) return null;

    const about = (p: { wait: number; minuteOfDay: number }) => (
        <>
            <b>~{roundToPostedStep(p.wait)} min</b> <span className="ld-nowrap">around {formatMinuteOfDay(p.minuteOfDay)}</span>
        </>
    );
    const rows: { label: string; cell: (c: (typeof columns)[number]) => ReactNode }[] = [
        { label: "First hour", cell: (c) => (c.first ? <><b>{formatWaitRange(c.first.lower, c.first.upper)}</b> <span className="ld-nowrap">from {formatMinuteOfDay(c.summary.opensAt)}</span></> : "–") },
        { label: "Quietest", cell: (c) => about(c.summary.quietest) },
        { label: "Busiest", cell: (c) => about(c.summary.peak) },
        { label: "Closes", cell: (c) => <>around {formatMinuteOfDay(c.summary.closesAt)}</> },
    ];

    return (
        <div className="lm-panel ld-panel">
            <h2 className="ld-title">Planning another day</h2>
            <p className="ld-sub">What this ride usually posts, from the last {profile.windowDays || 28} days.</p>
            <table className="ld-usual-table">
                <caption className="sr-only">Usual waits by kind of day</caption>
                <thead>
                    <tr>
                        <td />
                        {columns.map((c) => (
                            <th key={c.type} scope="col"><span className="ld-nowrap">{DAY_TYPE_LABEL[c.type]}</span>{" "}{c.type === todayType && <span className="ld-today">today</span>}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => (
                        <tr key={r.label}>
                            <th scope="row">{r.label}</th>
                            {columns.map((c) => <td key={c.type}>{r.cell(c)}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="ld-note">“Quietest” leaves out the first and last hour of the day, when nearly every line is short.</p>
        </div>
    );
}
