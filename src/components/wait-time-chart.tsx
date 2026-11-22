"use client"

import { useMemo } from "react"
import { Bar, BarChart, XAxis, YAxis, CartesianGrid, Cell, Tooltip } from "recharts"
import { ChartConfig, ChartContainer } from "@/components/ui/chart"
import type { RideHistoryEntry } from "@/lib/types"
import { formatParkTime } from "@/lib/pacific-time"
import { waitColor } from "@/lib/wait-format"

const chartConfig = {
    waitTime: { label: "Wait Time", color: "var(--gold)" },
} satisfies ChartConfig

interface WaitTimeChartProps {
    history: RideHistoryEntry[];
}

interface BarDatum {
    snapshotTime: string;
    /** null while the ride wasn't operating (the feed records those as 0). */
    waitTime: number | null;
    status?: string;
}

const STATUS_LABEL: Record<string, string> = {
    DOWN: "Temporarily down",
    CLOSED: "Closed",
    REFURBISHMENT: "Refurbishment",
};

/** "Posted waits" — one bar per reading, colored by wait level. */
export default function WaitTimeChart({ history }: WaitTimeChartProps) {
    const { data, yMax, yTicks } = useMemo(() => {
        const bars: BarDatum[] = (history ?? []).map((h) => ({
            snapshotTime: h.snapshotTime,
            waitTime: h.status === undefined || h.status === "OPERATING" ? h.waitTime : null,
            status: h.status,
        }));
        const peak = bars.reduce((m, b) => Math.max(m, b.waitTime ?? 0), 0);
        const step = peak <= 40 ? 10 : peak <= 90 ? 20 : peak <= 150 ? 30 : 60;
        const max = Math.max(step * 2, Math.ceil((peak + 1) / step) * step);
        const ticks: number[] = [];
        for (let v = 0; v <= max; v += step) ticks.push(v);
        return { data: bars, yMax: max, yTicks: ticks };
    }, [history]);

    if (data.length === 0) return null;

    return (
        <ChartContainer config={chartConfig} className="min-h-[220px] w-full aspect-[2.6/1] max-h-[380px]">
            <BarChart accessibilityLayer data={data} margin={{ top: 8, right: 8, bottom: 4, left: -16 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis
                    dataKey="snapshotTime"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={28}
                    tick={{ fill: "var(--ink-3)", fontSize: 12 }}
                    tickFormatter={(tick) => formatParkTime(new Date(tick))}
                />
                <YAxis tickLine={false} axisLine={false} width={44} domain={[0, yMax]} ticks={yTicks} tick={{ fill: "var(--ink-3)", fontSize: 12 }} />
                <Bar dataKey="waitTime" radius={[6, 6, 0, 0]} maxBarSize={26} minPointSize={3} isAnimationActive={false}>
                    {data.map((d, i) => (
                        <Cell key={i} fill={waitColor(d.waitTime)} />
                    ))}
                </Bar>
                <Tooltip
                    cursor={{ fill: "var(--card-3)" }}
                    isAnimationActive={false}
                    content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const d = payload[0].payload as BarDatum;
                        return (
                            <div style={{ padding: "8px 11px", borderRadius: 12, background: "var(--popover)", border: "1px solid var(--line)", boxShadow: "var(--shadow)", fontSize: 12.5, color: "var(--ink)" }}>
                                <div style={{ fontWeight: 800, fontSize: 14 }}>
                                    {d.waitTime !== null ? `${d.waitTime} min` : STATUS_LABEL[d.status ?? ""] ?? "No wait posted"}
                                </div>
                                <div style={{ color: "var(--ink-3)" }}>{formatParkTime(new Date(d.snapshotTime))}</div>
                            </div>
                        );
                    }}
                />
            </BarChart>
        </ChartContainer>
    );
}
