"use client";

import { useCallback, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { formatParkTime } from "@/lib/pacific-time";
import { timeTicks } from "@/lib/ride-detail";

/**
 * The frame both ride charts share: a wait axis, a park-time axis, a "Now"
 * marker, and a readout that follows a mouse, a finger or the arrow keys.
 * Hand-written SVG drawn at the container's real pixel size, so text stays
 * legible on a phone. The container's height comes from CSS, so nothing moves
 * when the chart arrives.
 */

export interface Scale {
    x: (t: number) => number;
    y: (wait: number) => number;
    /** Plot-area edges in pixels. */
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export interface ReadoutRow {
    label: string;
    value: string;
    strong?: boolean;
}

interface TimeChartProps {
    /** What the chart shows, in words; read out in place of the drawing. */
    description: string;
    start: number;
    end: number;
    /** Park midnight, so ticks land on the clock. */
    origin: number;
    yMax: number;
    yTicks: number[];
    now: number | null;
    /** Readout granularity in minutes. */
    stepMin: number;
    readout: (t: number) => ReadoutRow[];
    /** Y value to mark on the plot at `t`, if a line passes there. */
    markAt?: (t: number) => number | null;
    children: (scale: Scale) => ReactNode;
}

const PAD = { left: 34, right: 14, top: 24, bottom: 26 };

const hourLabel = (t: number) => formatParkTime(new Date(t)).replace(":00", "");

function useSize() {
    const [size, setSize] = useState<{ w: number; h: number } | null>(null);
    const observer = useRef<ResizeObserver | null>(null);
    const ref = useCallback((node: HTMLDivElement | null) => {
        observer.current?.disconnect();
        if (!node) return;
        const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight });
        measure();
        observer.current = new ResizeObserver(measure);
        observer.current.observe(node);
    }, []);
    return [ref, size] as const;
}

export default function TimeChart({ description, start, end, origin, yMax, yTicks, now, stepMin, readout, markAt, children }: TimeChartProps) {
    const [ref, size] = useSize();
    const [cursor, setCursor] = useState<number | null>(null);
    const hintId = useId();

    const step = stepMin * 60_000;
    const snap = (t: number) => Math.min(end, Math.max(start, Math.round((t - origin) / step) * step + origin));

    const left = PAD.left;
    const right = Math.max(left + 1, (size?.w ?? 0) - PAD.right);
    const top = PAD.top;
    const bottom = Math.max(top + 1, (size?.h ?? 0) - PAD.bottom);
    const x = (t: number) => left + ((t - start) / (end - start)) * (right - left);
    const y = (v: number) => bottom - (Math.min(v, yMax) / yMax) * (bottom - top);

    const onPointer = (e: PointerEvent<HTMLDivElement>) => {
        const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
        setCursor(snap(start + ((px - left) / (right - left)) * (end - start)));
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const from = cursor ?? snap(now ?? end);
        const jump = e.shiftKey ? 4 : 1;
        if (e.key === "ArrowLeft") setCursor(snap(from - (cursor === null ? 0 : step * jump)));
        else if (e.key === "ArrowRight") setCursor(snap(from + (cursor === null ? 0 : step * jump)));
        else if (e.key === "Home") setCursor(start);
        else if (e.key === "End") setCursor(end);
        else if (e.key === "Escape") setCursor(null);
        else return;
        e.preventDefault();
    };

    // The range can change under an open readout.
    const at = cursor !== null && cursor >= start && cursor <= end ? cursor : null;
    const rows = at !== null ? readout(at) : [];
    const mark = at !== null ? markAt?.(at) ?? null : null;
    const ticks = timeTicks(start, end, origin, Math.floor((right - left) / 64));
    const tipOnLeft = at !== null && x(at) > (left + right) / 2;

    return (
        <div
            ref={ref}
            className="ld-chart"
            role="group"
            tabIndex={0}
            aria-label={description}
            aria-describedby={hintId}
            onPointerDown={onPointer}
            onPointerMove={onPointer}
            onPointerLeave={(e) => {
                // A finger lifting also "leaves"; keep the readout up so it can be read.
                if (e.pointerType === "mouse") setCursor(null);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => setCursor(null)}
        >
            <span id={hintId} className="sr-only">Use the left and right arrow keys to read values. The same figures are in the table below.</span>
            {size && size.w > 0 && (
                <svg width={size.w} height={size.h} aria-hidden="true">
                    {yTicks.map((v) => (
                        <g key={v}>
                            <line x1={left} x2={right} y1={y(v)} y2={y(v)} className={v === 0 ? "ld-axis" : "ld-grid"} />
                            <text x={left - 8} y={y(v) + 4} textAnchor="end" className="ld-tick">{v}</text>
                        </g>
                    ))}
                    <text x={0} y={11} className="ld-tick">min</text>
                    {ticks.map((t) => (
                        <text key={t} x={x(t)} y={size.h - 7} textAnchor={x(t) < left + 14 ? "start" : x(t) > right - 14 ? "end" : "middle"} className="ld-tick">
                            {hourLabel(t)}
                        </text>
                    ))}

                    {children({ x, y, left, right, top, bottom })}

                    {now !== null && now >= start && now <= end && (
                        <g>
                            <line x1={x(now)} x2={x(now)} y1={top - 6} y2={bottom} className="ld-now" />
                            <text x={x(now)} y={top - 11} textAnchor={x(now) > right - 16 ? "end" : x(now) < left + 16 ? "start" : "middle"} className="ld-now-label">Now</text>
                        </g>
                    )}
                    {at !== null && <line x1={x(at)} x2={x(at)} y1={top} y2={bottom} className="ld-cursor" />}
                    {at !== null && mark !== null && <circle cx={x(at)} cy={y(mark)} r={5} className="ld-mark" />}
                </svg>
            )}
            <div className="ld-tip" role="status" style={at === null ? undefined : tipOnLeft ? { right: (size?.w ?? 0) - x(at) + 12 } : { left: x(at) + 12 }}>
                {at !== null && (
                    <>
                        <div className="ld-tip-time">{formatParkTime(new Date(at))}</div>
                        {rows.length === 0 && <div>No wait posted</div>}
                        {rows.map((r) => (
                            <div key={r.label} className="ld-tip-row">
                                <span>{r.label}</span>
                                <span style={{ fontWeight: r.strong ? 800 : 600 }}>{r.value}</span>
                            </div>
                        ))}
                    </>
                )}
            </div>
        </div>
    );
}

/** A stepped path: a posted wait holds until the next reading replaces it. */
export function stepPath(run: { t: number; wait: number }[], s: Scale, holdUntil: number): string {
    if (run.length === 0) return "";
    let d = `M${s.x(run[0].t).toFixed(1)} ${s.y(run[0].wait).toFixed(1)}`;
    for (let i = 1; i < run.length; i++) d += `H${s.x(run[i].t).toFixed(1)}V${s.y(run[i].wait).toFixed(1)}`;
    if (holdUntil > run[run.length - 1].t) d += `H${s.x(holdUntil).toFixed(1)}`;
    // A lone reading still deserves a visible mark.
    else if (run.length === 1) d += "h2";
    return d;
}

/** Hatched blocks with a label where the ride was down — a pattern, not just a colour. */
export function DownSpans({ spans, scale }: { spans: { from: number; to: number }[]; scale: Scale }) {
    const id = useId();
    const { x, top, bottom, left, right } = scale;
    return (
        <g>
            <defs>
                <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="6" className="ld-hatch" />
                </pattern>
            </defs>
            {spans.map((d) => {
                const from = Math.max(left, x(d.from));
                const width = Math.max(2, Math.min(right, x(d.to)) - from);
                return (
                    <g key={d.from}>
                        <rect x={from} y={top} width={width} height={bottom - top} fill={`url(#${id})`} />
                        {width > 40 && <text x={from + width / 2} y={bottom - 8} textAnchor="middle" className="ld-down-label">Down</text>}
                    </g>
                );
            })}
        </g>
    );
}
