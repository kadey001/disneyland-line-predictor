import "@/styles/detail.css";
import { RideCardSkeleton } from "@/components/ride-card";

/** Loading placeholders that hold each screen's layout while its data arrives. */

const SHELL: React.CSSProperties = {
    width: "min(1180px,100%)",
    margin: "0 auto",
    padding: "clamp(22px,3.4vh,38px) clamp(16px,3vw,30px) clamp(60px,8vh,90px)",
};

export function GridSkeleton() {
    return (
        <section className="br" aria-busy="true" aria-label="Loading wait times">
            <div className="lm-skeleton" style={{ width: "min(420px,80%)", height: 36, marginBottom: 10 }} />
            <div className="lm-skeleton" style={{ width: "min(300px,60%)", height: 18, marginBottom: 58 }} />
            <div className="lm-skeleton" style={{ height: 48, borderRadius: 14, marginBottom: 8 }} />
            <div className="lm-skeleton" style={{ height: 56, borderRadius: 18, marginBottom: 12 }} />
            <div className="br-grid" data-view="auto">
                {Array.from({ length: 12 }, (_, i) => <RideCardSkeleton key={i} />)}
            </div>
        </section>
    );
}

/** Mirrors the loaded detail page block for block (same classes, same heights), so nothing moves when it arrives. */
export function DetailSkeleton() {
    return (
        <section className="ld" aria-busy="true" aria-label="Loading attraction">
            <div className="ld-bar">
                <div className="lm-skeleton" style={{ width: 130, height: 20 }} />
                <div className="lm-skeleton" style={{ width: 142, height: 44, borderRadius: 999 }} />
            </div>
            <div className="ld-tags">
                <div className="lm-skeleton" style={{ width: 170, height: 28, borderRadius: 999 }} />
            </div>
            <div className="lm-skeleton ld-name-skeleton" />
            <div className="ld-live">
                <div className="lm-skeleton" style={{ width: 190, height: 20 }} />
            </div>
            <div className="lm-skeleton ld-decision-skeleton" />
            <div className="lm-skeleton ld-chart-skeleton" />
        </section>
    );
}
