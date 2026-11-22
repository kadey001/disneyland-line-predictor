"use client"

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

const ICON: React.CSSProperties = { stroke: "var(--gold)", fill: "none", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };

function MoonIcon() {
    return (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style={ICON}>
            <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />
        </svg>
    );
}

function SunIcon() {
    return (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style={ICON}>
            <circle cx="12" cy="12" r="4.2" />
            <path d="M12 2v2.4M12 19.6V22M4.2 4.2l1.7 1.7M18.1 18.1l1.7 1.7M2 12h2.4M19.6 12H22M4.2 19.8l1.7-1.7M18.1 5.9l1.7-1.7" />
        </svg>
    );
}

export function ThemeToggle() {
    const { setTheme, resolvedTheme } = useTheme();
    const [mounted, setMounted] = useState(false);

    useEffect(() => setMounted(true), []);

    // Before mount the resolved theme is unknown; show the night (moon) glyph to
    // match the default theme and avoid a hydration mismatch.
    const isNight = !mounted || resolvedTheme !== "light";

    return (
        <button
            type="button"
            onClick={() => setTheme(isNight ? "light" : "dark")}
            aria-label={isNight ? "Switch to day theme" : "Switch to night theme"}
            title={isNight ? "Switch to day" : "Switch to night"}
            className="lm-icon-btn"
            style={{ width: 42, height: 42, border: "1px solid var(--line)" }}
        >
            {isNight ? <MoonIcon /> : <SunIcon />}
        </button>
    );
}
