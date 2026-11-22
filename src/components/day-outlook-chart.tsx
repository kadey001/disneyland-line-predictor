"use client"

import { useMemo } from "react"
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts"
import { ChartConfig, ChartContainer } from "@/components/ui/chart"
import type { RideHistoryEntry } from "@/lib/types"
import { formatParkTime } from "@/lib/pacific-time"
import { typicalAtMinute, type ForecastPoint, type TypicalCell } from "@/lib/typical"

const chartConfig = {
    actual: { label: "Today", color: "var(--gold)" },
    usual: { label: "Usual", color: "var(--ink-3)" },
    forecast: { label: "Forecast", color: "var(--gold)" },
} satisfies ChartConfig

const STEP_MS = 5 * 60000;
const HOUR_MS = 60 * 60000;

interface Row {
    t: number;
    actual: number | null;
    usual: number | null;
    usualBand: [number, number] | null;
    forecast: number | null;
    forecastBand: [number, number] | null;
}

export interface DayOutlookChartProps {
    /** Today's samples for the ride, oldest first. */
    history: RideHistoryEntry[];
    /** Usual-wait cells for today's day type (empty when no profile yet). */
    cells: (TypicalCell | null)[];
    /** Forward forecast points, soonest first. */
    forecast: ForecastPoint[];
    /** Current posted wait, used to join the forecast to the present. */
    currentWait: number | null;
    now: Date;
    /** Epoch ms of the Pacific midnight of the current park day's date. */
    dayStart: number;
}

/** Linear interpolation of a forecast (anchored at now) to an arbitrary time. */
function forecastAt(
    anchors: { t: number; wait: number; lower: number; upper: number }[],
    t: number,
): { wait: number; lower: number; upper: number } | null {
    if (anchors.length < 2 || t < anchors[0].t || t > anchors[anchors.length - 1].t) return null;
    for (let i = 1; i < anchors.length; i++) {
        const a = anchors[i - 1];
        const b = anchors[i];
        if (t <= b.t) {
            const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
            return {
                wait: a.wait + (b.wait - a.wait) * f,
                lower: a.lower + (b.lower - a.lower) * f,
                upper: a.upper + (b.upper - a.upper) * f,
            };
        }
    }
    return null;
}

/**
 * "Today, and what's ahead": today's posted wait drawn over the usual range for
 * this kind of day, with the forecast continuing from now. One chart answers
 * "is this normal?" and "is it about to get better?" together.
 */
export default function DayOutlookChart({ history, cells, forecast, currentWait, now, dayStart }: DayOutlookChartProps) {
    const model = useMemo(() => {
        const nowMs = now.getTime();
        // Samples from the small hours belong to last night's close; starting
        // the axis there would leave most of the chart empty.
        const earliest = dayStart + 4 * HOUR_MS;
        const samples = (history ?? [])
            .map((h) => ({ t: new Date(h.snapshotTime).getTime(), wait: h.status === undefined || h.status === "OPERATING" ? h.waitTime : null }))
            .filter((s) => !isNaN(s.t) && s.t >= earliest && s.t <= nowMs + STEP_MS)
            .sort((a, b) => a.t - b.t);
        const operating = samples.filter((s) => s.wait !== null);

        const usualSlots = cells.map((c, i) => (c ? i : -1)).filter((i) => i >= 8); // from 4 AM
        const usualStart = usualSlots.length ? dayStart + usualSlots[0] * 30 * 60000 : NaN;
        const usualEnd = usualSlots.length ? dayStart + (usualSlots[usualSlots.length - 1] + 1) * 30 * 60000 : NaN;

        const anchors = currentWait !== null && forecast.length
            ? [
                // Start on the grid row at/before now so the forecast joins today's line.
                { t: Math.floor(nowMs / STEP_MS) * STEP_MS, wait: currentWait, lower: currentWait, upper: currentWait },
                ...forecast.map((p) => ({ t: new Date(p.time).getTime(), wait: p.wait, lower: p.lower, upper: p.upper })),
            ].filter((a) => !isNaN(a.t))
            : [];

        const starts = [operating[0]?.t, usualStart].filter((v): v is number => v !== undefined && !isNaN(v));
        const ends = [operating[operating.length - 1]?.t, usualEnd, anchors[anchors.length - 1]?.t].filter((v): v is number => v !== undefined && !isNaN(v));
        if (!starts.length || !ends.length) return null;

        const start = Math.floor(Math.min(...starts) / STEP_MS) * STEP_MS;
        const end = Math.ceil(Math.max(...ends) / STEP_MS) * STEP_MS;
        if (end - start < HOUR_MS) return null;

        const rows: Row[] = [];
        let si = 0;
        for (let t = start; t <= end; t += STEP_MS) {
            // Nearest sample within half a step either side; a non-operating
            // sample leaves a gap in the line rather than a zero.
            while (si < samples.length - 1 && Math.abs(samples[si + 1].t - t) <= Math.abs(samples[si].t - t)) si++;
            const s = samples[si];
            const actual = s && Math.abs(s.t - t) <= STEP_MS / 2 + 60000 && t <= nowMs ? s.wait : null;

            const minuteOfDay = (t - dayStart) / 60000;
            const cell = minuteOfDay >= 0 && minuteOfDay < 1440 ? typicalAtMinute(cells, minuteOfDay) : null;
            const fc = forecastAt(anchors, t);

            rows.push({
                t,
                actual,
                usual: cell ? Math.round(cell.p50) : null,
                usualBand: cell ? [Math.round(cell.p25), Math.round(cell.p75)] : null,
                forecast: fc ? Math.round(fc.wait) : null,
                forecastBand: fc ? [Math.round(fc.lower), Math.round(fc.upper)] : null,
            });
        }

        const ticks: number[] = [];
        const tickStep = end - start > 10 * HOUR_MS ? 2 * HOUR_MS : HOUR_MS;
        for (let t = Math.ceil((start - dayStart) / tickStep) * tickStep + dayStart; t <= end; t += tickStep) ticks.push(t);

        // Even, round Y ticks sized to the tallest thing drawn (including the bands).
        let peak = 0;
        for (const r of rows) {
            peak = Math.max(peak, r.actual ?? 0, r.usualBand?.[1] ?? 0, r.forecastBand?.[1] ?? 0);
        }
        const yStep = peak <= 40 ? 10 : peak <= 90 ? 20 : peak <= 150 ? 30 : 60;
        const yMax = Math.max(yStep * 2, Math.ceil((peak + 2) / yStep) * yStep);
        const yTicks: number[] = [];
        for (let v = 0; v <= yMax; v += yStep) yTicks.push(v);

        return { rows, start, end, ticks, yMax, yTicks, nowMs, hasForecast: anchors.length > 1, hasUsual: usualSlots.length > 0 };
    }, [history, cells, forecast, currentWait, now, dayStart]);

    if (!model) return null;

    const hourLabel = (t: number) => formatParkTime(new Date(t)).replace(":00", "");

    return (
        <ChartContainer config={chartConfig} className="min-h-[240px] w-full aspect-[2.4/1] max-h-[420px]">
            <ComposedChart accessibilityLayer data={model.rows} margin={{ top: 24, right: 10, bottom: 4, left: -16 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis
                    dataKey="t"
                    type="number"
                    scale="time"
                    domain={[model.start, model.end]}
                    ticks={model.ticks}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={18}
                    tick={{ fill: "var(--ink-3)", fontSize: 12 }}
                    tickFormatter={hourLabel}
                />
                <YAxis tickLine={false} axisLine={false} width={44} domain={[0, model.yMax]} ticks={model.yTicks} tick={{ fill: "var(--ink-3)", fontSize: 12 }} />

                {model.hasUsual && (
                    <Area type="monotone" dataKey="usualBand" stroke="none" fill="var(--ink-3)" fillOpacity={0.16} connectNulls={false} isAnimationActive={false} activeDot={false} />
                )}
                {model.hasUsual && (
                    <Line type="monotone" dataKey="usual" stroke="var(--ink-3)" strokeWidth={1.6} strokeDasharray="2 5" strokeLinecap="round" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
                )}
                {model.hasForecast && (
                    <Area type="monotone" dataKey="forecastBand" stroke="none" fill="var(--gold)" fillOpacity={0.18} connectNulls={false} isAnimationActive={false} activeDot={false} />
                )}
                {model.hasForecast && (
                    <Line type="monotone" dataKey="forecast" stroke="var(--gold)" strokeWidth={2.6} strokeDasharray="7 6" strokeLinecap="round" dot={false} activeDot={{ r: 4, fill: "var(--gold)", stroke: "none" }} connectNulls={false} isAnimationActive={false} />
                )}
                <Line type="stepAfter" dataKey="actual" stroke="var(--gold)" strokeWidth={3} strokeLinejoin="round" dot={false} activeDot={{ r: 4, fill: "var(--gold)", stroke: "none" }} connectNulls={false} isAnimationActive={false} />

                {model.nowMs >= model.start && model.nowMs <= model.end && (
                    <ReferenceLine x={model.nowMs} stroke="var(--ink-2)" strokeOpacity={0.55} strokeDasharray="3 4" label={{ value: "Now", position: "top", fill: "var(--ink-2)", fontSize: 11.5, fontWeight: 700, offset: 8 }} />
                )}

                <Tooltip
                    cursor={{ stroke: "var(--line)", strokeWidth: 1 }}
                    isAnimationActive={false}
                    content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const row = payload[0].payload as Row;
                        // At "now" the forecast only repeats the live number.
                        const showForecast = row.forecast !== null && row.actual === null;
                        if (row.actual === null && row.usual === null && !showForecast) return null;
                        return (
                            <div style={{ minWidth: 150, padding: "9px 11px", borderRadius: 12, background: "var(--popover)", border: "1px solid var(--line)", boxShadow: "var(--shadow)", fontSize: 12.5, color: "var(--ink)" }}>
                                <div style={{ fontWeight: 700, marginBottom: 5, color: "var(--ink-2)" }}>{formatParkTime(new Date(row.t))}</div>
                                {row.actual !== null && <TipRow label="Today" value={`${row.actual} min`} strong />}
                                {showForecast && (
                                    <TipRow label="Forecast" value={`~${row.forecast} min`} hint={row.forecastBand ? `${row.forecastBand[0]}–${row.forecastBand[1]}` : undefined} strong />
                                )}
                                {row.usual !== null && (
                                    <TipRow label="Usual" value={`${row.usual} min`} hint={row.usualBand ? `${row.usualBand[0]}–${row.usualBand[1]}` : undefined} />
                                )}
                            </div>
                        );
                    }}
                />
            </ComposedChart>
        </ChartContainer>
    );
}

function TipRow({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
    return (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 14, lineHeight: 1.6 }}>
            <span style={{ color: "var(--ink-3)" }}>{label}</span>
            <span style={{ fontWeight: strong ? 800 : 600, fontVariantNumeric: "tabular-nums" }}>
                {value}
                {hint && <span style={{ fontWeight: 500, color: "var(--ink-3)" }}> ({hint})</span>}
            </span>
        </div>
    );
}
