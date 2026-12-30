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

export function DetailSkeleton() {
    return (
        <section style={SHELL} aria-busy="true" aria-label="Loading attraction">
            <div className="lm-skeleton" style={{ width: 130, height: 20, marginBottom: 22 }} />
            <div className="lm-skeleton" style={{ width: 110, height: 28, borderRadius: 999, marginBottom: 12 }} />
            <div className="lm-skeleton" style={{ width: "min(460px,85%)", height: 52, marginBottom: 22 }} />
            <div className="lm-skeleton" style={{ width: "100%", height: 96, borderRadius: 20, marginBottom: 16 }} />
            <div style={{ display: "grid", gap: "clamp(12px,1.6vw,16px)", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,180px),1fr))", marginBottom: 18 }}>
                {Array.from({ length: 4 }, (_, i) => <div key={i} className="lm-skeleton" style={{ height: 108, borderRadius: 18 }} />)}
            </div>
            <div className="lm-skeleton" style={{ width: "100%", height: 340, borderRadius: 22 }} />
        </section>
    );
}
