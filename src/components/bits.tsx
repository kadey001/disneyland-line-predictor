"use client";

import type { CSSProperties, ReactNode } from "react";
import type { StatusMeta, TrendInfo } from "@/lib/wait-format";
import type { RideAdvice, UsualVerdict } from "@/lib/typical";
import { formatAgo, formatParkTime, formatParkTimeRounded } from "@/lib/pacific-time";

/** Small shared presentational pieces used across the home, grid and detail screens. */

const HEART_PATH = "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8l1.1 1L12 21l7.7-7.6 1.1-1a5.5 5.5 0 0 0 0-7.8Z";
const SPARKLE_PATH = "M12 2 L13.7 9.1 L21 11 L13.7 12.9 L12 22 L10.3 12.9 L3 11 L10.3 9.1 Z";

export function HeartIcon({ filled, size = 16 }: { filled: boolean; size?: number }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width={size}
            height={size}
            aria-hidden="true"
            style={{
                fill: filled ? "var(--gold)" : "none",
                stroke: filled ? "var(--gold)" : "currentColor",
                strokeWidth: filled ? 1.5 : 2,
                strokeLinejoin: "round",
            }}
        >
            <path d={HEART_PATH} />
        </svg>
    );
}

export function SparkleIcon({ size = 16, glow = false }: { size?: number; glow?: boolean }) {
    return (
        <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{ flex: "none", filter: glow ? "drop-shadow(0 0 6px var(--glow))" : undefined }}>
            <path d={SPARKLE_PATH} style={{ fill: "var(--gold)" }} />
        </svg>
    );
}

export function ArrowIcon({ rot = 0, color = "currentColor", size = 13 }: { rot?: number; color?: string; size?: number }) {
    return (
        <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={{ transform: `rotate(${rot}deg)`, flex: "none" }}>
            <path d="M12 4 L19 14 L13.5 14 L13.5 20 L10.5 20 L10.5 14 L5 14 Z" style={{ fill: color }} />
        </svg>
    );
}

export function StatusPill({ status, pulse = false, size = "sm" }: { status: StatusMeta; pulse?: boolean; size?: "sm" | "md" }) {
    const md = size === "md";
    return (
        <span
            style={{
                display: "inline-flex",
                alignItems: "center",
                gap: md ? 7 : 6,
                fontSize: md ? 13 : 12,
                fontWeight: 700,
                padding: md ? "5px 12px" : "4px 10px",
                borderRadius: 999,
                whiteSpace: "nowrap",
                color: status.color,
                // The tint sits on a card base so the label stays readable on open sky too.
                background: `linear-gradient(${status.bg}, ${status.bg}), var(--card-2)`,
            }}
        >
            <span className={pulse && status.kind === "open" ? "anim-pulse" : undefined} style={{ width: md ? 7 : 6, height: md ? 7 : 6, borderRadius: "50%", background: status.color, flex: "none" }} />
            {status.label}
        </span>
    );
}

export function ParkTag({ label, hue }: { label: string; hue: string }) {
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 700, color: "var(--ink-2)", padding: "5px 10px", borderRadius: 999, background: "var(--card-2)", border: "1px solid var(--line-2)", whiteSpace: "nowrap" }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: hue, flex: "none" }} />
            {label}
        </span>
    );
}

/** "↓ 15 min under usual" — only rendered for a real deviation, never for "about usual". */
export function UsualBadge({ verdict, style }: { verdict: UsualVerdict | null; style?: CSSProperties }) {
    if (!verdict || verdict.kind === "typical") return null;
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 700, color: verdict.color, ...style }}>
            <ArrowIcon rot={verdict.kind === "quieter" ? 180 : 0} color={verdict.color} size={12} />
            {verdict.short}
        </span>
    );
}

/** "Go now · ~45 min by 5:00 PM" — only for a forecast that says to act, never for "steady". */
export function OutlookLine({ advice, style }: { advice: RideAdvice | null; style?: CSSProperties }) {
    if (!advice || advice.kind === "steady" || !advice.at || advice.wait === undefined) return null;
    const when = formatParkTimeRounded(new Date(advice.at));
    const go = advice.kind === "go";
    const color = go ? "var(--gold-2)" : "var(--open)";
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color, ...style }}>
            <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" style={{ stroke: "currentColor", fill: "none", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", flex: "none" }}>
                <circle cx="12" cy="12" r="9" />
                <polyline points="12 7 12 12 15.5 14" />
            </svg>
            {go ? `Go now · about ${advice.wait} min by ${when}` : `Shorter around ${when} · about ${advice.wait} min`}
        </span>
    );
}

export function TrendLine({ trend, style, suffix = "" }: { trend: TrendInfo | null; style?: CSSProperties; suffix?: string }) {
    if (!trend) return null;
    return (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: trend.color, ...style }}>
            <ArrowIcon rot={trend.rot} color={trend.color} />
            {trend.label}
            {suffix}
        </span>
    );
}

/** Browsers report a dropped connection as "Failed to fetch" and the like; say it plainly. */
export function plainError(error: string | null): string | null {
    return error && /failed to fetch|networkerror|load failed/i.test(error) ? "No connection." : error;
}

interface LiveStatusProps {
    /** Newest reading in the feed. */
    latest: Date | null;
    /** Current time; null until mounted (renders a neutral label meanwhile). */
    now: Date | null;
    feedDelayed: boolean;
    /** The park is closed and the feed is quiet for the night (expected, not a delay). */
    resting?: boolean;
    error: string | null;
    isRefreshing: boolean;
    onRefresh: () => void;
}

/**
 * The freshness line: a live dot with "updated 2 min ago", turning into an
 * explicit notice when the feed is behind or a refresh failed — so an old
 * snapshot is never passed off as live.
 */
export function LiveStatus({ latest, now, feedDelayed, resting = false, error, isRefreshing, onRefresh }: LiveStatusProps) {
    let dot = "var(--open)";
    let text: ReactNode = "Live";
    if (feedDelayed && latest) {
        dot = "var(--mod)";
        text = <>Live data is delayed · last update {formatParkTime(latest)} park time</>;
    } else if (error) {
        dot = "var(--busy)";
        text = <>{plainError(error)} Showing the last update{latest ? ` from ${formatParkTime(latest)}` : ""}.</>;
    } else if (resting && latest) {
        dot = "var(--ink-3)";
        text = <>Park closed · last checked {formatParkTime(latest)} park time</>;
    } else if (latest && now) {
        text = <>Live · updated {formatAgo(latest, now)}</>;
    }

    let announcement = "";
    if (feedDelayed) announcement = "Live data is delayed.";
    else if (error) announcement = `${plainError(error)} Showing the last update.`;

    return (
        <div style={{ display: "inline-flex", alignItems: "center", gap: 9, fontSize: 13, fontWeight: 600, color: "var(--ink-2)", minHeight: 36 }}>
            <span aria-hidden="true" className={!feedDelayed && !resting && !error ? "anim-pulse" : undefined} style={{ width: 8, height: 8, borderRadius: "50%", background: dot, flex: "none", boxShadow: `0 0 8px ${dot}` }} />
            <span>{text}</span>
            {/* Only trouble is announced: a live region around "updated 2 min
                ago" would interrupt a screen reader twice a minute. */}
            <span role="status" className="sr-only">{announcement}</span>
            <button type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh wait times" title="Refresh" className="lm-icon-btn" style={{ width: 32, height: 32 }}>
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" className={isRefreshing ? "lm-spin" : undefined} style={{ stroke: "currentColor", fill: "none", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}>
                    <path d="M20 11a8 8 0 1 0-2.3 5.7" />
                    <polyline points="20 4 20 11 13 11" />
                </svg>
            </button>
        </div>
    );
}

/**
 * Centered message card for empty / unavailable states. Pass `headingLevel={1}`
 * when the notice is the whole page, so the page still has a main heading.
 */
export function Notice({ title, children, action, headingLevel = 2 }: { title: string; children?: ReactNode; action?: ReactNode; headingLevel?: 1 | 2 }) {
    const Heading = headingLevel === 1 ? "h1" : "h2";
    return (
        <div className="lm-panel" style={{ textAlign: "center", padding: "clamp(36px,6vh,60px) 24px" }}>
            <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 60, height: 60, borderRadius: "50%", background: "var(--card-2)", border: "1px solid var(--line-2)", marginBottom: 16 }}>
                <SparkleIcon size={24} glow />
            </div>
            <Heading className="font-serif" style={{ fontSize: 27, fontWeight: 700, lineHeight: 1.15, margin: "0 0 6px", color: "var(--ink)" }}>{title}</Heading>
            {children && <div style={{ margin: "0 auto", fontSize: 15, lineHeight: 1.55, color: "var(--ink-2)", maxWidth: 440 }}>{children}</div>}
            {action && <div style={{ marginTop: 20, display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>{action}</div>}
        </div>
    );
}
