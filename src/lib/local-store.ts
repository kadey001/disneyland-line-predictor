import { useCallback, useSyncExternalStore } from "react";

/**
 * A tiny localStorage-backed store for preferences (favorites, sort order,
 * chart range). Built on useSyncExternalStore so that:
 *  - every component reading a key sees the same value and updates together,
 *  - other tabs stay in sync (the browser's `storage` event),
 *  - the server render and first client render agree (both use the fallback),
 *    with the stored value applied right after hydration.
 */

type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();
// Parsed-value cache keyed by the raw string, so getSnapshot returns a stable
// reference until the stored value actually changes.
const snapshots = new Map<string, { raw: string | null; value: unknown }>();

function readRaw(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null; // storage disabled (private mode, blocked cookies)
    }
}

function emit(key: string) {
    listeners.get(key)?.forEach((listener) => listener());
}

function subscribe(key: string, listener: Listener): () => void {
    let set = listeners.get(key);
    if (!set) {
        set = new Set();
        listeners.set(key, set);
    }
    set.add(listener);

    const onStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) listener();
    };
    window.addEventListener("storage", onStorage);

    return () => {
        set.delete(listener);
        window.removeEventListener("storage", onStorage);
    };
}

function getSnapshot<T>(key: string, fallback: T): T {
    const raw = readRaw(key);
    const cached = snapshots.get(key);
    if (cached && cached.raw === raw) return cached.value as T;

    let value: T = fallback;
    if (raw !== null) {
        try {
            value = JSON.parse(raw) as T;
        } catch {
            value = fallback;
        }
    }
    snapshots.set(key, { raw, value });
    return value;
}

export function writeLocal<T>(key: string, value: T): void {
    const raw = JSON.stringify(value);
    // Update the snapshot first so readers see the new value even when the
    // write itself is refused (quota, storage disabled).
    snapshots.set(key, { raw, value });
    try {
        window.localStorage.setItem(key, raw);
    } catch {
        const blocked = snapshots.get(key);
        if (blocked) blocked.raw = readRaw(key);
    }
    emit(key);
}

/**
 * useState-like access to a persisted value. `fallback` must be a stable
 * reference (a module constant or primitive), since it doubles as the server
 * snapshot.
 */
export function useLocalValue<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] {
    const value = useSyncExternalStore(
        useCallback((listener: Listener) => subscribe(key, listener), [key]),
        () => getSnapshot(key, fallback),
        () => fallback,
    );

    const setValue = useCallback(
        (next: T | ((prev: T) => T)) => {
            // Read the live snapshot (not a render-time closure) so rapid
            // successive updates compose correctly.
            const prev = getSnapshot(key, fallback);
            writeLocal(key, typeof next === "function" ? (next as (p: T) => T)(prev) : next);
        },
        [key, fallback],
    );

    return [value, setValue];
}
