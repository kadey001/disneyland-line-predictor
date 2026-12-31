import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchUpstream = vi.fn();
const loadWaitTimes = vi.fn();
// Stands in for Next's Data Cache: stores resolved values by argument, like the real one.
const durable = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
    unstable_cache: (fn: (...args: string[]) => Promise<unknown>) => async (...args: string[]) => {
        const key = args.join("|");
        if (!durable.has(key)) durable.set(key, await fn(...args));
        return durable.get(key);
    },
}));
vi.mock("./wait-times-server", () => ({
    fetchUpstream: (...args: unknown[]) => fetchUpstream(...args),
    loadWaitTimes: (...args: unknown[]) => loadWaitTimes(...args),
}));

import { getAllTypicalProfiles, getTypicalProfile, resetTypicalStoreForTests } from "./typical-server";

const RIDES = ["a", "b", "c", "d"];
const NOW = new Date("2026-10-21T19:00:00Z");
const NEXT_DAY = new Date("2026-10-22T19:00:00Z");

function atlas() {
    return { data: { attractionAtlas: [{ rides: RIDES.map((rideId) => ({ rideId })) }] } };
}

/** Upstream calls that resolve only when the test says so. */
function deferredUpstream() {
    const calls: { rideId: string; resolve: () => void; reject: (e: Error) => void }[] = [];
    fetchUpstream.mockImplementation(({ rideId }: { rideId: string }) =>
        new Promise((resolve, reject) => {
            calls.push({ rideId, resolve: () => resolve({ groupedRidesHistory: { [rideId]: [] } }), reject });
        }));
    return calls;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
    resetTypicalStoreForTests();
    durable.clear();
    fetchUpstream.mockReset();
    loadWaitTimes.mockReset();
    loadWaitTimes.mockResolvedValue(atlas());
    vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("typical-server", () => {
    it("returns what is ready within the budget and reports the rest as pending", async () => {
        const calls = deferredUpstream();
        const first = getAllTypicalProfiles(NOW, 30);
        await tick();
        expect(calls.map((c) => c.rideId)).toEqual(["a", "b"]); // two at a time
        calls[0].resolve();
        const result = await first;
        expect(Object.keys(result.profiles)).toEqual(["a"]);
        expect(result.pending).toBe(3);

        // A second request joins the same builds instead of starting new ones.
        const second = getAllTypicalProfiles(NOW, 2000);
        for (let i = 1; i < 4; i++) {
            await vi.waitFor(() => expect(calls.length).toBeGreaterThan(i));
            calls[i].resolve();
        }
        const done = await second;
        expect(Object.keys(done.profiles).sort()).toEqual(RIDES);
        expect(done.pending).toBe(0);
        expect(fetchUpstream).toHaveBeenCalledTimes(4);
    });

    it("serves a stale profile at once while rebuilding it", async () => {
        fetchUpstream.mockResolvedValue({ groupedRidesHistory: {} });
        const original = await getTypicalProfile("a", NOW);
        expect(fetchUpstream).toHaveBeenCalledTimes(1);

        const calls = deferredUpstream();
        const stale = await getTypicalProfile("a", NEXT_DAY); // resolves without waiting
        expect(stale).toBe(original);
        expect(calls).toHaveLength(1);
        calls[0].resolve();
        await tick();
        expect(await getTypicalProfile("a", NEXT_DAY)).not.toBe(original);
        expect(calls).toHaveLength(1); // fresh now: no further fetch
    });

    it("joins a build already queued rather than fetching the ride twice", async () => {
        const calls = deferredUpstream();
        void getAllTypicalProfiles(NOW, 5);
        await tick();
        const wanted = getTypicalProfile("d", NOW);
        for (let i = 0; i < 4; i++) {
            await vi.waitFor(() => expect(calls.length).toBeGreaterThan(i));
            calls[i].resolve();
        }
        await wanted;
        expect(fetchUpstream).toHaveBeenCalledTimes(4);
    });

    it("leaves a failed ride out and does not retry it straight away", async () => {
        fetchUpstream.mockImplementation(({ rideId }: { rideId: string }) =>
            rideId === "b" ? Promise.reject(new Error("upstream timeout")) : Promise.resolve({ groupedRidesHistory: {} }));
        const result = await getAllTypicalProfiles(NOW, 1000);
        expect(Object.keys(result.profiles).sort()).toEqual(["a", "c", "d"]);
        expect(result.pending).toBe(0);

        await getAllTypicalProfiles(NOW, 1000);
        expect(fetchUpstream).toHaveBeenCalledTimes(4); // "b" is in backoff
        await expect(getTypicalProfile("b", NOW)).rejects.toThrow(); // an explicit ask does retry
    });

    it("reads a profile another instance built today, but never stores an empty one", async () => {
        const history = [{ waitTime: 20, status: "OPERATING", snapshotTime: "2026-10-20T19:00:00Z" }];
        fetchUpstream.mockImplementation(async ({ rideId }: { rideId: string }) =>
            ({ groupedRidesHistory: { [rideId]: rideId === "a" ? history : [] } }));
        const built = await getTypicalProfile("a", NOW);
        await getTypicalProfile("b", NOW);
        expect(fetchUpstream).toHaveBeenCalledTimes(2);

        resetTypicalStoreForTests(); // a new instance: memory gone, Data Cache kept
        expect(await getTypicalProfile("a", NOW)).toEqual(built);
        expect(fetchUpstream).toHaveBeenCalledTimes(2);
        await getTypicalProfile("b", NOW);
        expect(fetchUpstream).toHaveBeenCalledTimes(3);
        await getTypicalProfile("a", new Date(NEXT_DAY.getTime() + 1)); // still served, rebuilt behind the scenes
        await vi.waitFor(() => expect(fetchUpstream).toHaveBeenCalledTimes(4));
    });
});
