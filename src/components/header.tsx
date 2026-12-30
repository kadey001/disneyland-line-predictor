"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { HeartIcon, SparkleIcon } from "@/components/bits";
import { useFavorites } from "@/hooks/use-favorites";

const NAV = [
    { label: "Home", href: "/", className: "lm-seg lm-nav-home" },
    { label: "Wait Times", href: "/wait-times", className: "lm-seg" },
    { label: "How it works", href: "/how-it-works", className: "lm-seg lm-nav-how" },
];

export default function Header() {
    const pathname = usePathname();

    return (
        <header
            style={{
                position: "sticky",
                top: 0,
                zIndex: 30,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "8px clamp(10px,3vw,30px)",
                backdropFilter: "blur(12px)",
                WebkitBackdropFilter: "blur(12px)",
                background: "var(--header)",
                borderBottom: "1px solid var(--line-2)",
            }}
        >
            <Link
                href="/"
                aria-label="Line Magic home"
                aria-current={pathname === "/" ? "page" : undefined}
                style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 44, textDecoration: "none", borderRadius: 10, flex: "none" }}
            >
                <span className="lm-brand-mark" style={{ lineHeight: 0 }}><SparkleIcon size={24} glow /></span>
                <span className="font-serif lm-wordmark" style={{ fontWeight: 700, fontSize: "clamp(20px,2.4vw,27px)", letterSpacing: ".4px", lineHeight: 1, whiteSpace: "nowrap" }}>
                    <span style={{ color: "var(--ink)" }}>Line</span> <span style={{ color: "var(--gold-2)" }}>Magic</span>
                </span>
            </Link>

            <div style={{ display: "flex", alignItems: "center", gap: "clamp(5px,1vw,10px)" }}>
                {/* Which of "Wait Times" and "Saved" is current depends on ?show=,
                    which isn't known while a static page is being prerendered. */}
                <Suspense fallback={<HeaderNav pathname={pathname} savedView={false} />}>
                    <HeaderNavWithQuery pathname={pathname} />
                </Suspense>
                <ThemeToggle />
            </div>
        </header>
    );
}

function HeaderNavWithQuery({ pathname }: { pathname: string }) {
    const show = useSearchParams().get("show");
    const savedView = pathname === "/wait-times" && show === "saved";
    return <HeaderNav pathname={pathname} savedView={savedView} />;
}

function HeaderNav({ pathname, savedView }: { pathname: string; savedView: boolean }) {
    const { count } = useFavorites();
    const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href) && !savedView);

    return (
        <nav aria-label="Main" style={{ display: "flex", alignItems: "center", gap: "clamp(5px,1vw,10px)" }}>
            <div className="lm-seg-group" style={{ borderRadius: 999, flexWrap: "nowrap", gap: 2, padding: 2 }}>
                {NAV.map((n) => (
                    <Link
                        key={n.href}
                        href={n.href}
                        className={n.className}
                        aria-current={isActive(n.href) ? "page" : undefined}
                        style={{ display: "inline-flex", alignItems: "center", borderRadius: 999, textDecoration: "none", fontSize: "clamp(13px,1.3vw,14.5px)", padding: "8px clamp(10px,1.6vw,18px)" }}
                    >
                        {n.label}
                    </Link>
                ))}
            </div>
            <Link
                href="/wait-times?show=saved"
                className="lm-icon-btn"
                aria-label={count > 0 ? `Saved rides (${count})` : "Saved rides"}
                aria-current={savedView ? "page" : undefined}
                title="Saved rides"
                style={{ borderColor: "var(--line)" }}
            >
                {savedView ? <span style={{ display: "flex", ["--gold" as string]: "var(--on-gold)" }}><HeartIcon filled size={17} /></span> : <HeartIcon filled={count > 0} size={17} />}
                {count > 0 && (
                    <span aria-hidden="true" style={{ position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, color: "var(--on-gold)", background: "var(--gold-fill)" }}>
                        {count}
                    </span>
                )}
            </Link>
        </nav>
    );
}
