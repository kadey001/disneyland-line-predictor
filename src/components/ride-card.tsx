"use client";

import { memo, useState } from "react";
import Link from "next/link";
import type { RideVM } from "@/lib/ride-list";
import type { RideAdvice, UsualVerdict } from "@/lib/typical";
import { formatMinuteOfDay, formatParkTime, formatParkTimeRounded } from "@/lib/pacific-time";
import { isOperating, measuredMeta, trendInfo, waitColor } from "@/lib/wait-format";
import { SPARK_H, SPARK_W, stoppedSince, waitSpark, type Heading, type UsualOpening } from "@/lib/browse";
import { ArrowIcon, HeartIcon } from "@/components/bits";

type Tone = "good" | "mod" | "busy" | "dim" | "ink";

/** Same thresholds as everywhere else, mapped onto this page's text-safe colours. */
const TONE_OF: Record<string, Tone> = { "var(--open)": "good", "var(--mod)": "mod", "var(--busy)": "busy" };
const toneOf = (color: string): Tone => TONE_OF[color] ?? "dim";

interface RideCardProps {
    ride: RideVM;
    isFav: boolean;
    onToggleFav: (id: string) => void;
    /** Off when the list is already narrowed to one park. */
    showPark?: boolean;
    /** Live wait vs the usual for this hour; null when unknown. */
    verdict?: UsualVerdict | null;
    /** Forecast advice for the next few hours; only "go" / "wait" are shown. */
    outlook?: RideAdvice | null;
    /** Forecast an hour out. When given it replaces the outlook, so an order based on it explains itself. */
    heading?: Heading | null;
    /** Usual wait right now, for a ride that is stopped while the park runs. */
    usualWait?: number | null;
    /** What the ride usually does at its next opening. */
    opening?: UsualOpening | null;
    /** The whole park is closed: the opening wait becomes the main figure. */
    resting?: boolean;
}

interface NoteLine {
    text: string;
    tone: Tone;
    icon?: "up" | "down" | "clock";
}

/** The number on a ride, or the word that stands in for it. */
interface Figure {
    value: string | null;
    word: string;
    tone: Tone;
    /** Read out after the ride's name. */
    spoken: string;
}

function Note({ text, tone, icon }: NoteLine) {
    return (
        <span className="br-note" data-tone={tone}>
            {icon === "clock" ? (
                <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" }}>
                    <circle cx="12" cy="12" r="9" />
                    <polyline points="12 7 12 12 15.5 14" />
                </svg>
            ) : icon ? (
                <ArrowIcon rot={icon === "up" ? 0 : 180} size={12} />
            ) : null}
            {text}
        </span>
    );
}

/** Estimates land on round times; "6 PM" is shorter than "6:00 PM" and claims no more. */
const roughTime = (iso: string) => formatParkTimeRounded(new Date(iso)).replace(":00", "");

const opensPhrase = (o: UsualOpening) => `${formatMinuteOfDay(o.opensAt)}${o.tomorrow ? " tomorrow" : ""}`;

function describeRunning({ ride, verdict, outlook, heading }: RideCardProps, seenAt: string | null): { figure: Figure; notes: NoteLine[] } {
    if (ride.waitTime === null) {
        return {
            figure: { value: null, word: ride.isStale ? "No data" : "Open", tone: "ink", spoken: ride.isStale ? "no recent data" : "open, no wait posted" },
            notes: [ride.isStale ? { text: `Delayed · as of ${seenAt}`, tone: "mod", icon: "clock" } : { text: "No wait posted", tone: "dim" }],
        };
    }
    const value = String(ride.waitTime);
    if (ride.isStale) {
        // Still shown, but drained of colour and dated: it may no longer be true.
        return {
            figure: { value, word: "", tone: "dim", spoken: `data delayed, ${value} minute wait as of ${seenAt}` },
            notes: [{ text: `Delayed · as of ${seenAt}`, tone: "mod", icon: "clock" }],
        };
    }

    const notes: NoteLine[] = [];
    let spoken = `${value} minute wait`;
    if (verdict) {
        const { kind } = verdict;
        spoken += `, ${verdict.short.toLowerCase()}`;
        // The big number beside it already says minutes; without the unit this fits on the park's line.
        const short = verdict.short.replace(" min ", " ");
        notes.push(kind === "typical"
            ? { text: short, tone: "dim" }
            : { text: short, tone: kind === "quieter" ? "good" : "busy", icon: kind === "quieter" ? "down" : "up" });
    }
    const trend = trendInfo(ride.history);
    if (heading) {
        const tone: Tone = heading.change >= 5 ? "busy" : heading.change <= -5 ? "good" : "dim";
        notes.push({
            text: `~${heading.wait} min by ${roughTime(heading.at)}`,
            tone,
            icon: tone === "busy" ? "up" : tone === "good" ? "down" : "clock",
        });
    } else if (outlook && outlook.kind !== "steady" && outlook.at && outlook.wait !== undefined) {
        const when = roughTime(outlook.at);
        notes.push(outlook.kind === "go"
            ? { text: `Go now · ~${outlook.wait} min by ${when}`, tone: "mod", icon: "clock" }
            : { text: `Eases to ~${outlook.wait} min by ${when}`, tone: "good", icon: "clock" });
    } else if (trend && trend.dir !== "flat") {
        // The forecast says where the line is heading; the short-term trend would
        // only repeat (or contradict) it, so it is the fallback.
        notes.push({ text: `${trend.label} in half an hour`, tone: toneOf(trend.color), icon: trend.dir });
    }
    const measured = measuredMeta(ride.waitTime, ride.measuredWait);
    if (measured) notes.push({ text: `Actual ${measured.value} min · ${measured.label}`, tone: toneOf(measured.color) });
    return { figure: { value, word: "", tone: toneOf(waitColor(ride.waitTime)), spoken }, notes };
}

/** Turns a ride's state into what the row says. Each way of not having a wait gets its own words. */
function describe(props: RideCardProps): { figure: Figure; notes: NoteLine[] } {
    const { ride, usualWait, opening, resting } = props;
    const seenAt = ride.lastUpdated ? formatParkTime(new Date(ride.lastUpdated)) : null;
    if (isOperating(ride.status)) return describeRunning(props, seenAt);

    const notes: NoteLine[] = [];
    if (ride.isStale) {
        return {
            figure: { value: null, word: "No data", tone: "dim", spoken: "no recent data" },
            notes: [{ text: `Delayed · as of ${seenAt}`, tone: "mod", icon: "clock" }],
        };
    }
    if (ride.status === "REFURBISHMENT") {
        return {
            figure: { value: null, word: "Closed", tone: "dim", spoken: "closed for refurbishment" },
            notes: [{ text: "Refurbishment", tone: "dim" }],
        };
    }
    if (resting && opening) {
        const at = opensPhrase(opening);
        const builds = opening.peak.wait >= opening.wait + 10;
        const peakHour = formatMinuteOfDay(Math.round(opening.peak.minuteOfDay / 60) * 60);
        notes.push({ text: `At ${formatMinuteOfDay(opening.opensAt)}${builds ? ` · up to ${opening.peak.wait} min by ${peakHour}` : ""}`, tone: "dim" });
        return {
            figure: { value: `~${opening.wait}`, word: "", tone: "ink", spoken: `closed, usually about ${opening.wait} minutes at ${at}` },
            notes,
        };
    }
    if (ride.status === "DOWN") {
        const since = stoppedSince(ride.history);
        notes.push({ text: since ? `Stopped around ${formatParkTime(new Date(since))}` : "Temporarily stopped", tone: "busy" });
        if (usualWait != null) notes.push({ text: `Usually ${usualWait} min now`, tone: "dim" });
        return { figure: { value: null, word: "Down", tone: "busy", spoken: "temporarily down" }, notes };
    }
    if (ride.status === "CLOSED") {
        if (usualWait != null && !resting) notes.push({ text: `Usually ${usualWait} min now`, tone: "dim" });
        else if (opening) notes.push({ text: `Usually opens ${opensPhrase(opening)}`, tone: "dim" });
        return { figure: { value: null, word: "Closed", tone: "dim", spoken: "closed" }, notes };
    }
    return {
        figure: { value: null, word: "No data", tone: "dim", spoken: "no wait information" },
        notes: [{ text: "Not reporting a status", tone: "dim" }],
    };
}

/** One ride. browse.css lays the same markup out as a row or as a card. */
function RideCard(props: RideCardProps) {
    const { ride, isFav, onToggleFav, showPark = true } = props;
    const { figure, notes } = describe(props);
    // Prefetching a ride page runs a history query upstream. Left to Next, every
    // ride on screen would do that on load, so wait for a sign of interest.
    const [wanted, setWanted] = useState(false);
    const want = () => setWanted(true);
    const spark = ride.isOpen ? waitSpark(ride.history) : null;
    const sparkSpan = spark && (spark.hours < 1 ? "30 min" : `${spark.hours} hr`);

    return (
        <article className="br-ride" style={{ ["--hue" as string]: ride.hue }}>
            <h2 className="font-serif br-name">
                <Link
                    href={`/wait-times/${ride.id}`}
                    prefetch={wanted ? null : false}
                    onPointerEnter={want}
                    onTouchStart={want}
                    onFocus={want}
                    className="lm-stretch"
                    aria-label={`${ride.name}, ${figure.spoken}`}
                >
                    {ride.name}
                </Link>
            </h2>

            <div className="br-wait" data-tone={figure.tone}>
                {figure.value !== null ? (
                    <>
                        <span className="br-num">{figure.value}</span>
                        <span className="br-unit">min</span>
                    </>
                ) : (
                    <span className="br-word">{figure.word}</span>
                )}
            </div>

            <div className="br-info">
                {showPark && (
                    <span className="br-parkname">
                        <span className="br-dot" aria-hidden="true" />
                        {ride.parkLabel}
                    </span>
                )}
                <div className="br-extra">
                    {notes.map((n) => <Note key={n.text} {...n} />)}
                </div>
            </div>

            {spark && (
                <div className="br-spark" data-tone={figure.tone}>
                    <svg
                        viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
                        width="104"
                        height="30"
                        preserveAspectRatio="none"
                        role="img"
                        aria-label={`Went from ${spark.from} to ${spark.to} minutes over the last ${sparkSpan}`}
                    >
                        <path d={spark.path} vectorEffect="non-scaling-stroke" style={{ fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }} />
                    </svg>
                    <span aria-hidden="true">last {sparkSpan}</span>
                </div>
            )}

            <button
                type="button"
                className="br-fav"
                onClick={() => onToggleFav(ride.id)}
                // The name stays put and aria-pressed carries the state; changing both would say it twice.
                aria-label={`Save ${ride.name}`}
                aria-pressed={isFav}
                title={isFav ? "Remove from saved rides" : "Save this ride"}
            >
                <HeartIcon filled={isFav} size={19} />
            </button>
        </article>
    );
}

// The list re-renders on every keystroke; a ride only needs to when its own data changes.
export default memo(RideCard);

/** Placeholder with the same footprint as a RideCard, in either layout. */
export function RideCardSkeleton() {
    return (
        <div className="br-ride" aria-hidden="true" style={{ ["--hue" as string]: "var(--line)" }}>
            <div className="br-name"><div className="lm-skeleton" style={{ width: "72%", height: 20 }} /></div>
            <div className="br-wait"><div className="lm-skeleton" style={{ width: 44, height: 34 }} /></div>
            <div className="br-info">
                <div className="br-parkname"><div className="lm-skeleton" style={{ width: 96, height: 14, borderRadius: 6 }} /></div>
                <div className="br-extra" />
            </div>
        </div>
    );
}
