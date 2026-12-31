import { formatMinuteOfDay } from "@/lib/pacific-time";
import { typicalCurve, type TypicalProfile } from "@/lib/typical";

interface UsualDayStripProps {
    profile: TypicalProfile | undefined;
    /** 0 = Sunday … 6 = Saturday. */
    weekday: number;
    /** The dot: a moment of the day and the wait there. */
    marker: { minuteOfDay: number; wait: number; label: string } | null;
}

const HEIGHT = 64;

/**
 * The shape of a ride's usual day in one glance: the normal range as a soft
 * ridge, the typical wait as its line, and a dot for the wait being talked
 * about. Decorative beside a sentence that says the same thing, so it is
 * hidden from assistive tech. Keeps its height while the profile loads.
 */
export default function UsualDayStrip({ profile, weekday, marker }: UsualDayStripProps) {
    // Slots after midnight belong to the end of the night before; leave them out.
    const curve = typicalCurve(profile, weekday).filter((p) => p.minuteOfDay >= 5 * 60);
    if (curve.length < 6) return <div style={{ height: HEIGHT + 22 }} aria-hidden="true" />;

    const start = curve[0].minuteOfDay;
    const end = curve[curve.length - 1].minuteOfDay;
    const top = Math.max(...curve.map((p) => p.p75), marker?.wait ?? 0, 20) * 1.12;
    const x = (minute: number) => ((minute - start) / (end - start)) * 100;
    const y = (wait: number) => HEIGHT - (wait / top) * HEIGHT;
    const line = (key: "p25" | "p50" | "p75", points = curve) => points.map((p) => `${x(p.minuteOfDay).toFixed(2)},${y(p[key]).toFixed(1)}`).join(" L");

    const markerX = marker ? Math.min(100, Math.max(0, x(marker.minuteOfDay))) : 0;
    const label: React.CSSProperties = { position: "absolute", top: HEIGHT + 5, whiteSpace: "nowrap" };
    // The marker's label takes over from an end label it would collide with.
    const showStart = !marker || markerX > 30;
    const showEnd = !marker || markerX < 70;

    return (
        <div aria-hidden="true" style={{ position: "relative", height: HEIGHT + 22, fontSize: 12.5, color: "var(--ink-3)" }}>
            <svg viewBox={`0 0 100 ${HEIGHT}`} width="100%" height={HEIGHT} preserveAspectRatio="none" style={{ display: "block", overflow: "visible" }}>
                <path d={`M${line("p75")} L${line("p25", [...curve].reverse())} Z`} style={{ fill: "color-mix(in srgb, var(--ink-3) 26%, transparent)" }} />
                <path d={`M${line("p50")}`} vectorEffect="non-scaling-stroke" style={{ fill: "none", stroke: "var(--ink-3)", strokeWidth: 1.75, strokeLinejoin: "round" }} />
                <line x1="0" x2="100" y1={HEIGHT} y2={HEIGHT} vectorEffect="non-scaling-stroke" style={{ stroke: "var(--line)", strokeWidth: 1 }} />
            </svg>
            {marker && (
                <>
                    <span style={{ position: "absolute", left: `${markerX}%`, top: y(marker.wait), height: HEIGHT - y(marker.wait), borderLeft: "2px dotted var(--gold)", marginLeft: -1 }} />
                    <span style={{ position: "absolute", left: `${markerX}%`, top: y(marker.wait), width: 14, height: 14, margin: "-7px 0 0 -7px", borderRadius: "50%", background: "var(--gold)", border: "2px solid var(--ink)" }} />
                    <span style={{ ...label, left: `${markerX}%`, transform: `translateX(-${markerX < 15 ? 0 : markerX > 85 ? 100 : 50}%)`, color: "var(--ink)", fontWeight: 700 }}>{marker.label}</span>
                </>
            )}
            {showStart && <span style={{ ...label, left: 0 }}>{formatMinuteOfDay(start - 15)}</span>}
            {showEnd && <span style={{ ...label, right: 0 }}>{formatMinuteOfDay(end + 15)}</span>}
        </div>
    );
}
