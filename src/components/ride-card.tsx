"use client";

import Link from "next/link";
import type { RideVM } from "@/lib/ride-list";
import type { RideAdvice, UsualVerdict } from "@/lib/typical";
import { formatParkTime } from "@/lib/pacific-time";
import { statusMeta, waitColor, sparkPath, trendInfo, measuredMeta, isOperating } from "@/lib/wait-format";
import { HeartIcon, OutlookLine, ParkTag, StatusPill, TrendLine, UsualBadge } from "@/components/bits";

interface RideCardProps {
    ride: RideVM;
    isFav: boolean;
    onToggleFav: (id: string) => void;
    /** Live wait vs the usual for this hour; null when unknown. */
    verdict?: UsualVerdict | null;
    /** Forecast advice for the next few hours; only "go" / "wait" are shown. */
    outlook?: RideAdvice | null;
}

export default function RideCard({ ride, isFav, onToggleFav, verdict = null, outlook = null }: RideCardProps) {
    const status = statusMeta(ride.status, ride.waitTime, { stale: ride.isStale });
    // A stale reading is still shown (dimmed, with its time) rather than hidden.
    const hasWait = isOperating(ride.status) && ride.waitTime !== null;
    const live = hasWait && !ride.isStale;
    const color = live ? waitColor(ride.waitTime) : "var(--down)";
    const spark = live ? sparkPath(ride.history) : "";
    const trend = live ? trendInfo(ride.history) : null;
    const measured = live ? measuredMeta(ride.waitTime, ride.measuredWait) : null;
    const showVerdict = live && verdict && verdict.kind !== "typical";
    const showOutlook = live && !!outlook && outlook.kind !== "steady";
    // The forecast says where the line is heading; the short-term trend arrow
    // would only repeat (or contradict) it.
    const showTrend = trend && trend.dir !== "flat" && !showOutlook;

    const waitText = hasWait ? `${ride.waitTime} minute wait` : status.label;

    return (
        <article
            className="lm-panel lm-lift anim-rise"
            style={{ position: "relative", display: "flex", flexDirection: "column", gap: 14, padding: 18, borderRadius: 20, overflow: "hidden" }}
        >
            <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: ride.hue }} />

            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                <ParkTag label={ride.parkLabel} hue={ride.hue} />
                <button
                    type="button"
                    onClick={() => onToggleFav(ride.id)}
                    aria-label={isFav ? `Remove ${ride.name} from saved rides` : `Save ${ride.name}`}
                    aria-pressed={isFav}
                    className="lm-icon-btn"
                    style={{ position: "relative", zIndex: 1, width: 36, height: 36, color: "var(--ink-3)" }}
                >
                    <HeartIcon filled={isFav} />
                </button>
            </div>

            <h3 className="font-serif" style={{ fontWeight: 700, fontSize: 23, lineHeight: 1.08, margin: 0, color: "var(--ink)" }}>
                <Link href={`/wait-times/${ride.id}`} className="lm-stretch" aria-label={`${ride.name}, ${waitText}`}>
                    {ride.name}
                </Link>
            </h3>

            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10, marginTop: "auto" }}>
                <div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 4, opacity: ride.isStale ? 0.55 : 1 }}>
                        <span style={{ fontWeight: 800, fontSize: 38, lineHeight: 1, color, fontVariantNumeric: "tabular-nums" }}>
                            {hasWait ? ride.waitTime : "—"}
                        </span>
                        {hasWait && <span style={{ fontSize: 13, color: "var(--ink-3)", fontWeight: 600 }}>min</span>}
                    </div>
                    {ride.isStale && ride.lastUpdated && (
                        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 5 }}>as of {formatParkTime(new Date(ride.lastUpdated))}</div>
                    )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 7 }}>
                    <StatusPill status={status} />
                    {spark && (
                        <svg viewBox="0 0 120 34" width="96" height="28" preserveAspectRatio="none" aria-hidden="true" style={{ display: "block" }}>
                            <path d={spark} style={{ fill: "none", stroke: color, strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", opacity: 0.9 }} />
                        </svg>
                    )}
                </div>
            </div>

            {(showVerdict || showTrend || showOutlook) && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 14px", borderTop: "1px solid var(--line-2)", paddingTop: 11 }}>
                    {showVerdict && <UsualBadge verdict={verdict} />}
                    {showTrend && <TrendLine trend={trend} suffix=" in the last half hour" />}
                    {showOutlook && <OutlookLine advice={outlook} />}
                </div>
            )}

            {measured && (
                <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, borderTop: "1px solid var(--line-2)", paddingTop: 11 }}>
                    <span style={{ fontWeight: 700, color: "var(--ink-2)", fontVariantNumeric: "tabular-nums" }}>Actual {measured.value}m</span>
                    <span aria-hidden="true" style={{ width: 3, height: 3, borderRadius: "50%", background: "var(--ink-3)", flex: "none" }} />
                    <span style={{ fontWeight: 600, color: measured.color }}>{measured.label}</span>
                </div>
            )}
        </article>
    );
}

/** Placeholder with the same footprint as a RideCard, for loading states. */
export function RideCardSkeleton() {
    return (
        <div className="lm-panel" aria-hidden="true" style={{ display: "flex", flexDirection: "column", gap: 14, padding: 18, borderRadius: 20, minHeight: 176 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div className="lm-skeleton" style={{ width: 96, height: 26, borderRadius: 999 }} />
                <div className="lm-skeleton" style={{ width: 36, height: 36, borderRadius: "50%" }} />
            </div>
            <div className="lm-skeleton" style={{ width: "72%", height: 24 }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: "auto" }}>
                <div className="lm-skeleton" style={{ width: 70, height: 38 }} />
                <div className="lm-skeleton" style={{ width: 64, height: 24, borderRadius: 999 }} />
            </div>
        </div>
    );
}
