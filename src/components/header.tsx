"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { HeartIcon, SparkleIcon } from "@/components/bits";
import { useFavorites } from "@/hooks/use-favorites";

const NAV = [
    { label: "Home", href: "/" },
    { label: "Wait Times", href: "/wait-times" },
];

export default function Header() {
    const pathname = usePathname();
    const { count } = useFavorites();

    const isActive = (href: string) =>
        href === "/" ? pathname === "/" : pathname.startsWith("/wait-times");

    return (
        <header
            style={{
                position: "sticky",
                top: 0,
                zIndex: 30,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "clamp(10px,1.6vw,16px) clamp(12px,3vw,30px)",
                backdropFilter: "blur(16px)",
                WebkitBackdropFilter: "blur(16px)",
                background: "var(--header)",
                borderBottom: "1px solid var(--line-2)",
            }}
        >
            <Link href="/" aria-label="Line Magic home" style={{ display: "flex", alignItems: "center", gap: 9, textDecoration: "none", borderRadius: 10, flex: "none" }}>
                <SparkleIcon size={24} glow />
                <span className="font-serif lm-wordmark" style={{ fontWeight: 700, fontSize: "clamp(20px,2.4vw,27px)", letterSpacing: ".4px", lineHeight: 1, whiteSpace: "nowrap" }}>
                    <span style={{ color: "var(--ink)" }}>Line</span> <span style={{ color: "var(--gold)" }}>Magic</span>
                </span>
            </Link>

            <div style={{ display: "flex", alignItems: "center", gap: "clamp(5px,1vw,10px)" }}>
                <nav aria-label="Main" className="lm-seg-group" style={{ borderRadius: 999, flexWrap: "nowrap", gap: 2 }}>
                    {NAV.map((n) => (
                        <Link
                            key={n.href}
                            href={n.href}
                            className={n.href === "/" ? "lm-seg lm-nav-home" : "lm-seg"}
                            aria-current={isActive(n.href) ? "page" : undefined}
                            style={{ display: "inline-flex", alignItems: "center", borderRadius: 999, textDecoration: "none", fontSize: "clamp(13px,1.3vw,14.5px)", padding: "8px clamp(10px,1.6vw,18px)" }}
                        >
                            {n.label}
                        </Link>
                    ))}
                </nav>
                <Link
                    href="/wait-times?show=saved"
                    className="lm-icon-btn"
                    aria-label={count > 0 ? `Saved rides (${count})` : "Saved rides"}
                    title="Saved rides"
                    style={{ position: "relative", width: 42, height: 42, border: "1px solid var(--line)" }}
                >
                    <HeartIcon filled={count > 0} size={17} />
                    {count > 0 && (
                        <span aria-hidden="true" style={{ position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, color: "var(--on-gold)", background: "var(--gold)" }}>
                            {count}
                        </span>
                    )}
                </Link>
                <ThemeToggle />
            </div>
        </header>
    );
}
