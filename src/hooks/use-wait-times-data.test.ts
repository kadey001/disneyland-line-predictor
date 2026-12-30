// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WaitTimesResponse } from "@/lib/types";
import { useWaitTimesData } from "./use-wait-times-data";

const RIDE = "ride-1";
const BODY: WaitTimesResponse = { liveWaitTime: [], attractionAtlas: [], groupedRidesHistory: {} };
const ok = async () => new Response(JSON.stringify(BODY));
const fail = async () => new Response("{}", { status: 502 });

const fetchMock = vi.fn();
let visibility: DocumentVisibilityState;

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const calls = (match = "") => fetchMock.mock.calls.filter(([url]) => String(url).includes(match)).length;

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5); // no jitter
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(ok));
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("useWaitTimesData", () => {
    it("loads on mount, then polls every minute until unmounted", async () => {
        const { result, unmount } = renderHook(() => useWaitTimesData());
        expect(result.current.isLoading).toBe(true);
        await advance(0);
        expect(result.current).toMatchObject({ isLoading: false, isRefreshing: false, error: null });
        expect(result.current.data).not.toBeNull();
        await advance(60_000);
        expect(calls()).toBe(2);
        unmount();
        await advance(300_000);
        expect(calls()).toBe(2);
    });

    it("does not poll while hidden, and catches up on return", async () => {
        renderHook(() => useWaitTimesData());
        await advance(0);
        visibility = "hidden";
        await advance(10 * 60_000);
        expect(calls()).toBe(1);
        visibility = "visible";
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus")); // both fire; only one request
        await advance(0);
        expect(calls()).toBe(2);
    });

    it("keeps the last data on failure, backs off, and recovers when back online", async () => {
        const { result } = renderHook(() => useWaitTimesData());
        await advance(0);
        fetchMock.mockImplementation(fail);
        await advance(60_000);
        expect(result.current.error).toMatch(/Couldn't reach/);
        expect(result.current.data).not.toBeNull();
        await advance(15_000);
        expect(calls()).toBe(3);
        await advance(29_000);
        expect(calls()).toBe(3); // second retry waits 30 s

        fetchMock.mockImplementation(ok);
        window.dispatchEvent(new Event("online"));
        await advance(0);
        expect(result.current.error).toBeNull();
        await advance(59_000);
        expect(calls()).toBe(4); // back to the normal interval
    });

    it("gives up on a hung request so polling continues", async () => {
        fetchMock.mockImplementationOnce((_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("x", "AbortError")))));
        const { result } = renderHook(() => useWaitTimesData());
        await advance(30_000);
        expect(result.current.error).toMatch(/Couldn't reach/);
        await advance(15_000);
        expect(result.current.error).toBeNull();
    });

    it("fetches a ride's own history once, and again after a long gap", async () => {
        renderHook(() => useWaitTimesData({ initialData: BODY, selectedRideId: RIDE }));
        await advance(0);
        await advance(120_000);
        expect(calls("ride_id")).toBe(1);
        visibility = "hidden";
        await advance(4 * 60 * 60_000);
        visibility = "visible";
        window.dispatchEvent(new Event("focus"));
        await advance(0);
        expect(calls("ride_id")).toBe(2);
    });

    it("loads a newly selected ride even while another request is in flight", async () => {
        const { rerender } = renderHook(({ id }) => useWaitTimesData({ selectedRideId: id }), { initialProps: { id: "a" } });
        rerender({ id: "b" });
        await advance(0);
        expect(calls("ride_id=b")).toBe(1);
    });
});
