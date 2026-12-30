"use client";

import { useMemo } from "react";
import TimeChart, { DownSpans, stepPath, type ReadoutRow, type Scale } from "@/components/time-chart";
import { formatParkTime } from "@/lib/pacific-time";
import { describeOutlook, forecastAt, hoursAhead, outlookModel, outlookRows, postedAt, readOutlook, runEnd, waitScale } from "@/lib/ride-detail";
import type { ForecastPoint, TypicalCell, TypicalProfile } from "@/lib/typical";
import type { RideHistoryEntry } from "@/lib/types";

export interface DayOutlookChartProps {
    /** Today's samples for the ride, oldest first. */
    history: RideHistoryEntry[];
    /** Usual-wait cells for today's day type (empty when no profile yet). */
    cells: (TypicalCell | null)[];
    profile: TypicalProfile | null;
    weekday: number;
    /** "Mon–Thu" or "Fri–Sun". */
    dayLabel: string;
    /** Forward forecast points, soonest first. */
    forecast: ForecastPoint[];
    /** Current posted wait, used to join the forecast to the present. */
    currentWait: number | null;
    now: Date;
    /** Epoch ms of the Pacific midnight of the current park day's date. */
    dayStart: number;
}

/**
 * Today's posted wait drawn over the usual range for this kind of day, with the
 * forecast continuing from now. One chart answers "is this normal?" and "is it
 * about to get better?" together. Three marks, each a different shape as well
 * as a colour: a solid stepped line, a soft band, a dashed line in its own band.
 */
export default function DayOutlookChart({ history, cells, profile, weekday, dayLabel, forecast, currentWait, now, dayStart }: DayOutlookChartProps) {
    const model = useMemo(
        () => outlookModel({ today: history, cells, forecast, currentWait, now, midnight: dayStart }),
        [history, cells, forecast, currentWait, now, dayStart],
    );
    if (!model) return null;

    const nowMs = now.getTime();
    const { max, ticks } = waitScale(model.peak);
    const hasPosted = model.posted.runs.length > 0;
    const hasUsual = model.usual.length > 0;
    const hasForecast = model.forecast.length > 1;
    const hasDown = model.posted.downs.length > 0;

    const readout = (t: number): ReadoutRow[] => {
        const r = readOutlook(model, cells, dayStart, nowMs, t);
        const rows: ReadoutRow[] = [];
        if (r.posted !== null) rows.push({ label: "Posted", value: `${r.posted} min`, strong: true });
        else if (r.down) rows.push({ label: "Posted", value: "ride down", strong: true });
        if (r.forecast) rows.push({ label: "Forecast", value: r.forecast, strong: true });
        if (r.forecastRange) rows.push({ label: "Likely", value: r.forecastRange });
        if (r.usual) rows.push({ label: "Usual", value: r.usual });
        return rows;
    };

    const rows = outlookRows(model, cells, dayStart, now);

    return (
        <>
            <div className="ld-legend" aria-hidden="true">
                {hasPosted && <span><svg width="22" height="10"><path d="M1 7H9V3H21" className="ld-posted" /></svg>Posted today</span>}
                {hasForecast && <span><svg width="22" height="12"><rect width="22" height="12" rx="3" className="ld-forecast-band" /><path d="M1 6H21" className="ld-forecast" /></svg>Forecast</span>}
                {hasUsual && <span><svg width="22" height="12"><rect width="22" height="12" rx="3" className="ld-usual-band" /><path d="M1 6H21" className="ld-usual" /></svg>Usual {dayLabel}</span>}
            </div>
            <TimeChart
                description={`Waits through the day. ${describeOutlook(model, hoursAhead(forecast, currentWait, now), profile, weekday)}`}
                start={model.start}
                end={model.end}
                origin={dayStart}
                yMax={max}
                yTicks={ticks}
                now={nowMs}
                stepMin={5}
                readout={readout}
                markAt={(t) => (t <= nowMs ? postedAt(model.posted, t) : forecastAt(model.forecast, t)?.wait ?? null)}
            >
                {(s) => (
                    <>
                        {model.usual.map((run) => (
                            <g key={run[0].t}>
                                <path d={bandPath(run.map((p) => ({ t: p.t, lower: p.p25, upper: p.p75 })), s)} className="ld-usual-band" />
                                <path d={linePath(run.map((p) => ({ t: p.t, v: p.p50 })), s)} className="ld-usual" />
                            </g>
                        ))}
                        <DownSpans spans={model.posted.downs} scale={s} />
                        {hasForecast && (
                            <>
                                <path d={bandPath(model.forecast, s)} className="ld-forecast-band" />
                                <path d={linePath(model.forecast.map((p) => ({ t: p.t, v: p.wait })), s)} className="ld-forecast" />
                            </>
                        )}
                        {model.posted.runs.map((run, i) => (
                            <path key={run[0].t} d={stepPath(run, s, runEnd(model.posted, i, currentWait !== null ? nowMs : null))} className="ld-posted" />
                        ))}
                    </>
                )}
            </TimeChart>
            <details className="ld-table">
                <summary>View as a table</summary>
                <div className="ld-table-scroll">
                    <table>
                        <caption className="sr-only">Waits by the hour, in park time</caption>
                        <thead>
                            <tr>
                                <th scope="col">Time</th>
                                {(hasPosted || hasDown) && <th scope="col">Posted</th>}
                                {hasForecast && <th scope="col">Forecast</th>}
                                {hasUsual && <th scope="col">Usual</th>}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => (
                                <tr key={r.t}>
                                    <th scope="row">{formatParkTime(new Date(r.t)).replace(":00", "")}</th>
                                    {(hasPosted || hasDown) && <td>{r.posted !== null ? `${r.posted} min` : r.down ? "Down" : "–"}</td>}
                                    {hasForecast && <td>{r.forecast ? `${r.forecast} (${r.forecastRange})` : "–"}</td>}
                                    {hasUsual && <td>{r.usual ?? "–"}</td>}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </>
    );
}

function linePath(points: { t: number; v: number }[], s: Scale): string {
    return points.map((p, i) => `${i ? "L" : "M"}${s.x(p.t).toFixed(1)} ${s.y(p.v).toFixed(1)}`).join("");
}

function bandPath(points: { t: number; lower: number; upper: number }[], s: Scale): string {
    const upper = linePath(points.map((p) => ({ t: p.t, v: p.upper })), s);
    const lower = linePath(points.slice().reverse().map((p) => ({ t: p.t, v: p.lower })), s);
    return `${upper}L${lower.slice(1)}Z`;
}
