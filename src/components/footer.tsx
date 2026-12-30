import Link from "next/link";
import { SparkleIcon } from "@/components/bits";

const LINKS = [
    { label: "Wait times", href: "/wait-times" },
    { label: "Saved rides", href: "/wait-times?show=saved" },
    { label: "How it works", href: "/how-it-works" },
];

const TEXT: React.CSSProperties = { margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "var(--ink-2)", maxWidth: "62ch" };

export default function Footer() {
    return (
        <footer style={{ position: "relative", zIndex: 1, borderTop: "1px solid var(--line)", background: "var(--card)" }}>
            <div className="lm-shell" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "14px 48px", paddingBlock: "24px 30px" }}>
                <div style={{ display: "grid", gap: 8, flex: "1 1 340px" }}>
                    <p style={TEXT}>
                        Waits are the times each ride posts, collected every few minutes from the public themeparks.wiki feed. All times are park time (Pacific).
                    </p>
                    <p style={TEXT}>
                        <span style={{ display: "inline-block", verticalAlign: "-2px", marginRight: 6 }}><SparkleIcon size={14} /></span>
                        Line Magic: a fictional park experience. Not affiliated with any real theme park.
                    </p>
                </div>
                <nav aria-label="Footer" style={{ display: "flex", flexWrap: "wrap", gap: "0 24px", alignContent: "flex-start" }}>
                    {LINKS.map((l) => (
                        <Link key={l.href} href={l.href} className="lm-link lm-link-tap">{l.label}</Link>
                    ))}
                </nav>
            </div>
        </footer>
    );
}
