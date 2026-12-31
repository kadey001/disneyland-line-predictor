"use client";

import { useMemo } from "react";
import TimeChart, { DownSpans, stepPath } from "@/components/time-chart";
import { formatParkTime } from "@/lib/pacific-time";
import { isDownAt, MAX_GAP_MS, postedAt, postedSeries, rangeSummary, runEnd, waitScale } from "@/lib/ride-detail";
import type { RideHistoryEntry } from "@/lib/types";

interface WaitTimeChartProps {
    /** Samples in the chosen range, oldest first; at least one posted while running. */
    history: RideHistoryEntry[];
    now: Date;
    /** Epoch ms of the park day's midnight. */
    dayStart: number;
    /** The ride is posting a wait right now, so its last reading still stands. */
    live: boolean;
}

const MIN_CHART_MS = 20 * 60_000;

const time = (t: number) => formatParkTime(new Date(t));

/** The posted wait, step by step, over the chosen range — with the range summed up in a sentence. */
export default function WaitTimeChart({ history, now, dayStart, live }: WaitTimeChartProps) {
    const nowMs = now.getTime();
    const series = useMemo(() => postedSeries(history, nowMs), [history, nowMs]);
    const summary = useMemo(() => rangeSummary(series), [series]);
    if (!summary) return null;

    if (summary.readings < 2) {
        return <p className="ld-empty">Only one wait has been posted in this range so far: {summary.first.wait} min at {time(summary.first.t)}.</p>;
    }

    // From the first reading to now, or to the last word when that was a while ago (the ride has closed).
    const lastT = Math.max(summary.last.t, ...series.downs.map((d) => d.to));
    const end = nowMs - lastT <= MAX_GAP_MS ? nowMs : lastT;
    const start = Math.min(summary.first.t, ...series.downs.map((d) => d.from));
    const { max, ticks } = waitScale(summary.high);

    const text = summary.low === summary.high
        ? `Held at ${summary.low} min since ${time(summary.first.t)}.`
        : `From ${summary.first.wait} min at ${time(summary.first.t)} to ${summary.last.wait} min at ${time(summary.last.t)}, moving between ${summary.low} and ${summary.high}. The posted number changed ${summary.changes === 1 ? "once" : `${summary.changes} times`}.`;

    const changes = series.runs.flatMap((run) => run.filter((r, i) => i === 0 || r.wait !== run[i - 1].wait).map((r) => ({ t: r.t, value: `${r.wait} min` })))
        .concat(series.downs.map((d) => ({ t: d.from, value: "Down" })))
        .sort((a, b) => b.t - a.t);

    // A few minutes stretched across a whole chart says less than the sentence does.
    if (end - start < MIN_CHART_MS) return <p className="ld-sub">{text}</p>;

    return (
        <>
            <p className="ld-sub">{text}</p>
            <TimeChart
                description={`Posted waits. ${text}`}
                start={start}
                end={end}
                origin={dayStart}
                yMax={max}
                yTicks={ticks}
                now={end === nowMs ? nowMs : null}
                stepMin={3}
                readout={(t) => {
                    const wait = postedAt(series, t);
                    if (wait !== null) return [{ label: "Posted", value: `${wait} min`, strong: true }];
                    return isDownAt(series, t) ? [{ label: "Posted", value: "ride down", strong: true }] : [];
                }}
                markAt={(t) => postedAt(series, t)}
            >
                {(s) => (
                    <>
                        <DownSpans spans={series.downs} scale={s} />
                        {series.runs.map((run, i) => {
                            const until = runEnd(series, i, live ? nowMs : null);
                            const d = stepPath(run, s, until);
                            const right = s.x(until).toFixed(1);
                            return (
                                <g key={run[0].t}>
                                    <path d={`${d}L${right} ${s.bottom}H${s.x(run[0].t).toFixed(1)}Z`} className="ld-posted-area" />
                                    <path d={d} className="ld-posted" />
                                </g>
                            );
                        })}
                    </>
                )}
            </TimeChart>
            <details className="ld-table">
                <summary>View every change as a table</summary>
                <div className="ld-table-scroll">
                    <table>
                        <caption className="sr-only">Each change to the posted wait, newest first, in park time</caption>
                        <thead><tr><th scope="col">From</th><th scope="col">Posted</th></tr></thead>
                        <tbody>
                            {changes.map((c) => <tr key={`${c.t}${c.value}`}><th scope="row">{time(c.t)}</th><td>{c.value}</td></tr>)}
                        </tbody>
                    </table>
                </div>
            </details>
        </>
    );
}
