import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RIDE = "0de1413a-73ee-46cf-af2e-c491cc7c7d3b";
const OTHER = "ffffffff-73ee-46cf-af2e-c491cc7c7d3b";
const BODY = {
    liveWaitTime: [],
    attractionAtlas: [{ parkId: "p", parkName: "P", rides: [{ rideId: RIDE, rideName: "R" }] }],
    groupedRidesHistory: {},
};
const ok = () => new Response(JSON.stringify(BODY));

const fetchMock = vi.fn();
let server: typeof import("./wait-times-server");

beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock.mockReset());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.resetModules();
    delete (globalThis as { __lineMagicWaitTimes?: unknown }).__lineMagicWaitTimes;
    server = await import("./wait-times-server");
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** fetch whose headers arrive but whose body only ends when aborted. */
const hangingBody = (_url: string, init: RequestInit) =>
    Promise.resolve(new Response(new ReadableStream({
        start(controller) {
            init.signal!.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
    })));

describe("fetchUpstream", () => {
    it("retries once when the service is starting or the connection drops", async () => {
        fetchMock.mockResolvedValueOnce(new Response("", { status: 503 })).mockResolvedValueOnce(ok());
        const p = server.fetchUpstream();
        await vi.advanceTimersByTimeAsync(500);
        expect((await p).attractionAtlas).toHaveLength(1);

        fetchMock.mockRejectedValue(new TypeError("fetch failed"));
        const failing = expect(server.fetchUpstream()).rejects.toMatchObject({ status: 502 });
        await vi.advanceTimersByTimeAsync(500);
        await failing;
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it("does not retry a definite error, and maps it to 502", async () => {
        fetchMock.mockResolvedValue(new Response("", { status: 500 }));
        await expect(server.fetchUpstream()).rejects.toMatchObject({ status: 502 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("times out a body that never finishes", async () => {
        fetchMock.mockImplementation(hangingBody);
        const p = expect(server.fetchUpstream({}, 1000)).rejects.toMatchObject({ status: 504 });
        await vi.advanceTimersByTimeAsync(1000);
        await p;
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects a body that isn't the expected shape", async () => {
        fetchMock.mockResolvedValue(new Response("null"));
        await expect(server.fetchUpstream()).rejects.toMatchObject({ status: 502 });
    });
});

describe("loadWaitTimes", () => {
    it("shares one upstream call between concurrent and later readers", async () => {
        fetchMock.mockImplementation(async () => ok());
        await Promise.all([server.loadWaitTimes(), server.loadWaitTimes()]);
        expect((await server.loadWaitTimes()).fromCache).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("shares its cache with another bundle's copy of the module", async () => {
        fetchMock.mockImplementation(async () => ok());
        await server.loadWaitTimes();
        vi.resetModules();
        const other = await import("./wait-times-server");
        expect(other.loadWaitTimes).not.toBe(server.loadWaitTimes);
        expect((await other.loadWaitTimes()).fromCache).toBe(true);
    });

    it("limits only the impatient caller's wait, not the shared request", async () => {
        let respond!: (r: Response) => void;
        fetchMock.mockReturnValue(new Promise((r) => { respond = r; }));
        const patient = server.loadWaitTimes();
        const impatient = expect(server.loadWaitTimes({}, 1000)).rejects.toMatchObject({ status: 504 });
        await vi.advanceTimersByTimeAsync(1000);
        await impatient;
        respond(ok());
        expect((await patient).fromCache).toBe(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("stands in the last good snapshot during an outage, without re-asking for a while", async () => {
        fetchMock.mockImplementationOnce(async () => ok());
        const { fetchedAt } = await server.loadWaitTimes();

        fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
        await vi.advanceTimersByTimeAsync(server.LIVE_CACHE_TTL_MS + 1);
        expect(await server.loadWaitTimes()).toMatchObject({ stale: true, fetchedAt });
        await server.loadWaitTimes();
        expect(fetchMock).toHaveBeenCalledTimes(2); // the second read was in the cooldown

        await vi.advanceTimersByTimeAsync(server.STALE_GRACE_MS);
        await expect(server.loadWaitTimes()).rejects.toMatchObject({ status: 502 });
    });
});

describe("unknown rides", () => {
    it("are recognised from the atlas and never queried upstream", async () => {
        fetchMock.mockImplementation(async () => ok());
        expect(await server.isUnknownRide(OTHER)).toBe(true);
        expect(await server.isUnknownRide(RIDE)).toBe(false);
        await server.getInitialWaitTimes(OTHER);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await server.getInitialWaitTimes(RIDE);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("are not declared unknown when the atlas couldn't be loaded", async () => {
        fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
        expect(await server.isUnknownRide(OTHER)).toBe(false);
        expect(await server.getInitialWaitTimes(RIDE)).toBeNull();
    });
});
