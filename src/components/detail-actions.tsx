"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { HeartIcon } from "@/components/bits";

const BROWSE = "/wait-times";

interface HistoryEntry {
    index: number;
    url: string | null;
}

/** The slice of the browser's Navigation API used here (not in TypeScript's DOM types yet). */
interface NavigationLike {
    currentEntry: HistoryEntry | null;
    entries(): HistoryEntry[];
}

/** The most recent browse-page entry behind this one in the tab's history, filters and all. */
function lastBrowseEntry(): { href: string; delta: number } | null {
    const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
    const current = nav?.currentEntry;
    if (!nav || !current) return null;
    const entries = nav.entries();
    for (let i = current.index - 1; i >= 0; i--) {
        const raw = entries[i]?.url;
        if (!raw) continue;
        const url = new URL(raw);
        if (url.origin === window.location.origin && url.pathname === BROWSE) {
            return { href: `${BROWSE}${url.search}`, delta: i - current.index };
        }
    }
    return null;
}

/**
 * Back to the browse page as the visitor left it. When it is in this tab's
 * history we return to that very entry, which keeps the filters and the scroll
 * position; otherwise (a shared link, an older browser) it's a plain link.
 */
export function BackLink() {
    const [href, setHref] = useState(BROWSE);
    useEffect(() => {
        const entry = lastBrowseEntry();
        if (entry) setHref(entry.href);
    }, []);

    const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const entry = lastBrowseEntry();
        if (!entry) return;
        e.preventDefault();
        window.history.go(entry.delta);
    };

    return (
        <Link href={href} onClick={onClick} className="ld-back">
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" className="ld-stroke">
                <polyline points="15 18 9 12 15 6" />
            </svg>
            All attractions
        </Link>
    );
}

export function SaveButton({ name, saved, onToggle }: { name: string; saved: boolean; onToggle: () => void }) {
    return (
        <button type="button" onClick={onToggle} aria-label={saved ? `Saved. Remove ${name} from saved rides` : `Save ${name}`} className="lm-btn ld-action">
            <HeartIcon filled={saved} size={17} />
            <span className="ld-save-label">{saved ? "Saved" : "Save"}</span>
        </button>
    );
}

/** Opens the device's share sheet, or copies the link where there isn't one. */
export function ShareButton({ name, text }: { name: string; text: string }) {
    const [message, setMessage] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
    }, []);

    const say = (m: string) => {
        setMessage(m);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setMessage(null), 2500);
    };

    const share = async () => {
        const url = `${window.location.origin}${window.location.pathname}`;
        if (navigator.share) {
            try {
                await navigator.share({ title: name, text, url });
                return;
            } catch (error) {
                if (error instanceof DOMException && error.name === "AbortError") return; // closed the sheet
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            say("Link copied");
        } catch {
            say("Couldn’t copy the link");
        }
    };

    return (
        <span className="ld-share">
            <button type="button" onClick={share} aria-label={`Share ${name}`} title="Share" className="lm-btn ld-action ld-action-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="ld-stroke">
                    <path d="M12 15V4" />
                    <polyline points="8 7.5 12 3.5 16 7.5" />
                    <path d="M7 11H5.5v9h13v-9H17" />
                </svg>
            </button>
            <span role="status" className="ld-toast">{message}</span>
        </span>
    );
}
