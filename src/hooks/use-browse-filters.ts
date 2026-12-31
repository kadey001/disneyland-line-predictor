import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLocalValue } from "@/lib/local-store";
import { isSortKey, type SortKey } from "@/lib/browse";
import { PARKS } from "@/lib/parks";

/** Long enough that a typed word is one URL write, short enough that a shared link is never behind. */
const URL_WRITE_DELAY_MS = 300;

function writeParams(change: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(window.location.search);
    change(params);
    const query = params.toString();
    // replaceState, not push: Back should leave the list, not undo filters one by one.
    window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
}

function setParam(key: string, value: string | null) {
    writeParams((params) => {
        if (value) params.set(key, value);
        else params.delete(key);
    });
}

/**
 * The browse page's filters. They live in the URL so they survive opening a
 * ride and coming back, and so a filtered view can be shared; the sort order is
 * also remembered between visits.
 *
 * The search text is the exception: the input is driven by local state and
 * copied to the URL after a pause. Next applies URL changes in a transition, so
 * an input fed straight from the URL re-renders late and throws the caret to the
 * end mid-word (and Safari rejects more than 100 replaceState calls in 30 s).
 */
export function useBrowseFilters() {
    const searchParams = useSearchParams();
    const [savedSort, setSavedSort] = useLocalValue<SortKey>("lineMagic.sort", "short");

    const urlQuery = searchParams.get("q") ?? "";
    const [search, setSearch] = useState(urlQuery);
    // The URL's query as last seen, and as last written from here: a change we
    // didn't write (Back, a header link) replaces what's in the box.
    const [seenQuery, setSeenQuery] = useState(urlQuery);
    const [writtenQuery, setWrittenQuery] = useState(urlQuery);
    if (urlQuery !== seenQuery) {
        setSeenQuery(urlQuery);
        if (urlQuery !== writtenQuery) {
            setWrittenQuery(urlQuery);
            setSearch(urlQuery);
        }
    }

    const commitSearch = useCallback((value: string) => {
        const query = value.trim();
        setWrittenQuery(query);
        setParam("q", query);
    }, []);

    useEffect(() => {
        if (search.trim() === writtenQuery) return;
        const id = setTimeout(() => commitSearch(search), URL_WRITE_DELAY_MS);
        return () => clearTimeout(id);
    }, [search, writtenQuery, commitSearch]);

    const urlSort = searchParams.get("sort");
    const remembered: SortKey = isSortKey(savedSort) ? savedSort : "short";

    const setSort = useCallback((sort: SortKey) => {
        setSavedSort(sort);
        setParam("sort", sort);
    }, [setSavedSort]);

    const clearFilters = useCallback(() => {
        setSearch("");
        setWrittenQuery("");
        writeParams((params) => ["q", "park", "show", "open"].forEach((key) => params.delete(key)));
    }, []);

    return {
        search,
        setSearch,
        /** Writes the search text to the URL now (on blur / Enter), ahead of the delay. */
        flushSearch: useCallback(() => {
            if (search.trim() !== writtenQuery) commitSearch(search);
        }, [search, writtenQuery, commitSearch]),
        sort: isSortKey(urlSort) ? urlSort : remembered,
        setSort,
        park: PARKS.find((p) => p.slug === searchParams.get("park")) ?? null,
        setPark: useCallback((slug: string | null) => setParam("park", slug), []),
        savedOnly: searchParams.get("show") === "saved",
        setSavedOnly: useCallback((on: boolean) => setParam("show", on ? "saved" : null), []),
        openOnly: searchParams.get("open") === "1",
        setOpenOnly: useCallback((on: boolean) => setParam("open", on ? "1" : null), []),
        clearFilters,
    };
}
