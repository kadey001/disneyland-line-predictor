"use client";

import type { CSSProperties } from "react";
import { PARKS } from "@/lib/parks";
import { SORT_OPTIONS, type SortKey } from "@/lib/browse";
import type { useBrowseFilters } from "@/hooks/use-browse-filters";
import { HeartIcon } from "@/components/bits";

/** "auto" follows the screen: rows on a phone, cards where there is room. */
export type BrowseView = "auto" | "list" | "cards";

const STROKE: CSSProperties = { stroke: "currentColor", fill: "none", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };

interface BrowseControlsProps {
    filters: ReturnType<typeof useBrowseFilters>;
    /** The order in use, which differs from the chosen one while the park is closed. */
    sort: SortKey;
    resting: boolean;
    /** The layout on screen; null until it is known (first render). */
    shownView: "list" | "cards" | null;
    onViewChange: (view: BrowseView) => void;
    savedCount: number;
    openCount: number;
    /** Called along with any change that reorders or narrows the list. */
    onChange: () => void;
}

export default function BrowseControls({ filters, sort, resting, shownView, onViewChange, savedCount, openCount, onChange }: BrowseControlsProps) {
    const { search, setSearch, flushSearch, setSort, park, setPark, savedOnly, setSavedOnly, openOnly, setOpenOnly } = filters;
    const act = (change: () => void) => () => {
        onChange();
        change();
    };

    return (
        <>
            <form
                role="search"
                className="br-find"
                onSubmit={(e) => {
                    e.preventDefault();
                    // Drops the on-screen keyboard so the results are visible (and flushes the text).
                    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
                }}
            >
                <div className="br-search">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style={STROKE}>
                        <circle cx="11" cy="11" r="7" />
                        <line x1="21" y1="21" x2="16.5" y2="16.5" />
                    </svg>
                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        onBlur={flushSearch}
                        placeholder="Find a ride"
                        aria-label="Find a ride by name or park"
                        className="lm-input"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="search"
                    />
                    {search && (
                        <button
                            type="button"
                            aria-label="Clear search"
                            className="br-clear"
                            onClick={(e) => {
                                setSearch("");
                                e.currentTarget.parentElement?.querySelector("input")?.focus();
                            }}
                        >
                            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style={STROKE}>
                                <line x1="6" y1="6" x2="18" y2="18" />
                                <line x1="18" y1="6" x2="6" y2="18" />
                            </svg>
                        </button>
                    )}
                </div>
                <div className="br-seg" role="group" aria-label="Layout">
                    <button type="button" aria-label="List" title="List" aria-pressed={shownView === "list"} onClick={act(() => onViewChange("list"))}>
                        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" style={STROKE}>
                            <path d="M4 6h16M4 12h16M4 18h16" />
                        </svg>
                    </button>
                    <button type="button" aria-label="Cards" title="Cards" aria-pressed={shownView === "cards"} onClick={act(() => onViewChange("cards"))}>
                        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" style={STROKE}>
                            <rect x="4" y="4" width="16" height="6.5" rx="1.5" />
                            <rect x="4" y="13.5" width="16" height="6.5" rx="1.5" />
                        </svg>
                    </button>
                </div>
            </form>

            <div className="br-bar">
                <div className="br-seg br-park" role="group" aria-label="Park">
                    <button type="button" aria-label="All parks" aria-pressed={!park} onClick={act(() => setPark(null))}>All</button>
                    {PARKS.map((p) => (
                        <button
                            key={p.slug}
                            type="button"
                            aria-pressed={park?.slug === p.slug}
                            onClick={act(() => setPark(p.slug))}
                            style={{ ["--hue" as string]: p.hue }}
                        >
                            <span className="br-dot" aria-hidden="true" />
                            {p.label}
                        </button>
                    ))}
                </div>

                <div className="br-tools" role="group" aria-label="Sort and filter">
                    <div className="br-sort">
                        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={STROKE}>
                            <path d="M7 4v16M7 20l-3.5-3.5M7 20l3.5-3.5M17 20V4M17 4l-3.5 3.5M17 4l3.5 3.5" />
                        </svg>
                        <select aria-label="Sort rides by" value={sort} onChange={(e) => act(() => setSort(e.target.value as SortKey))()}>
                            {SORT_OPTIONS.filter((o) => !resting || o.restingLabel).map((o) => (
                                <option key={o.key} value={o.key}>{resting ? o.restingLabel : o.label}</option>
                            ))}
                        </select>
                        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={STROKE}>
                            <polyline points="6 9 12 15 18 9" />
                        </svg>
                    </div>
                    <button type="button" className="br-toggle" aria-pressed={savedOnly} onClick={act(() => setSavedOnly(!savedOnly))}>
                        <HeartIcon filled={savedOnly || savedCount > 0} size={15} />
                        Saved
                        {savedCount > 0 && <span className="br-count">{savedCount}</span>}
                    </button>
                    {/* Nothing is open overnight, so the filter could only ever empty the list. */}
                    {(!resting || openOnly) && (
                        <button type="button" className="br-toggle" aria-pressed={openOnly} onClick={act(() => setOpenOnly(!openOnly))} style={{ ["--hue" as string]: "var(--open)" }}>
                            Open
                            <span className="br-count">{openCount}</span>
                        </button>
                    )}
                </div>
            </div>
        </>
    );
}
