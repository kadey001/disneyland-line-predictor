import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithRetry } from "./fetch-with-retry";

const URL_UNDER_TEST = "https://api.example.test/wait-times";

function res(status: number, headers?: Record<string, string>): Response {
    return new Response(JSON.stringify({ ok: status < 400 }), { status, headers });
}

/** fetch mock whose promise only settles when the per-attempt signal aborts. */
function hangingFetch() {
    return vi.fn((_url: unknown, opts?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
                reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
            });
        });
    });
}

beforeEach(() => {
    // error-logger + the retry path log noisily; keep test output quiet.
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("fetchWithRetry", () => {
    it("returns the response on first-try success without retrying", async () => {
        const fetchMock = vi.fn().mockResolvedValue(res(200));
        vi.stubGlobal("fetch", fetchMock);

        const response = await fetchWithRetry(URL_UNDER_TEST);
        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries a 502 then succeeds", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(res(502))
            .mockResolvedValueOnce(res(200));
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, { initialDelayMs: 10 });
        await vi.advanceTimersByTimeAsync(10);
        const response = await p;
        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry a 400 and returns it as-is", async () => {
        const fetchMock = vi.fn().mockResolvedValue(res(400));
        vi.stubGlobal("fetch", fetchMock);

        const response = await fetchWithRetry(URL_UNDER_TEST);
        expect(response.status).toBe(400);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("throws a RetryError carrying attempts and lastResponse when retries exhaust", async () => {
        const fetchMock = vi.fn().mockResolvedValue(res(503));
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, { maxRetries: 2, initialDelayMs: 10 });
        const rejection = expect(p).rejects.toMatchObject({
            name: "RetryError",
            attempts: 3,
            lastResponse: expect.objectContaining({ status: 503 }),
        });
        await vi.advanceTimersByTimeAsync(60);
        await rejection;
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("caps the exponential backoff at maxDelayMs", async () => {
        const fetchMock = vi.fn().mockResolvedValue(res(503));
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, {
            maxRetries: 2,
            initialDelayMs: 4000,
            backoffMultiplier: 10, // uncapped second delay would be 40s
            maxDelayMs: 5000,
        });
        const rejection = expect(p).rejects.toMatchObject({ name: "RetryError" });

        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(3999);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1); // first backoff: 4000ms
        expect(fetchMock).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(4999);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1); // second backoff capped at 5000ms
        expect(fetchMock).toHaveBeenCalledTimes(3);
        await rejection;
    });

    it("honors Retry-After given in seconds on a 429", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(res(429, { "Retry-After": "2" }))
            .mockResolvedValueOnce(res(200));
        vi.stubGlobal("fetch", fetchMock);

        // initialDelayMs of 500 would retry far sooner — proves the header won.
        const p = fetchWithRetry(URL_UNDER_TEST, { initialDelayMs: 500 });
        await vi.advanceTimersByTimeAsync(1999);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        const response = await p;
        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("honors Retry-After given as an HTTP-date on a 429", async () => {
        vi.setSystemTime(new Date("2026-07-15T17:00:00Z"));
        const retryAt = new Date(Date.now() + 3000).toUTCString();
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(res(429, { "Retry-After": retryAt }))
            .mockResolvedValueOnce(res(200));
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, { initialDelayMs: 500 });
        await vi.advanceTimersByTimeAsync(2500);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(600);
        const response = await p;
        expect(response.status).toBe(200);
    });

    it("aborts an attempt that exceeds timeoutMs", async () => {
        const fetchMock = hangingFetch();
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, { timeoutMs: 50, maxRetries: 0 });
        const rejection = expect(p).rejects.toMatchObject({
            name: "RetryError",
            attempts: 1,
            originalError: expect.objectContaining({ name: "AbortError" }),
        });
        await vi.advanceTimersByTimeAsync(50);
        await rejection;
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries a transient network error then succeeds", async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(new TypeError("fetch failed"))
            .mockResolvedValueOnce(res(200));
        vi.stubGlobal("fetch", fetchMock);

        const p = fetchWithRetry(URL_UNDER_TEST, { initialDelayMs: 10 });
        await vi.advanceTimersByTimeAsync(10);
        const response = await p;
        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("turns a socket closure on the final attempt into a synthetic 499", async () => {
        const socketError = new TypeError("fetch failed");
        (socketError as TypeError & { cause?: unknown }).cause = {
            code: "UND_ERR_SOCKET",
            message: "other side closed",
        };
        const fetchMock = vi.fn().mockRejectedValue(socketError);
        vi.stubGlobal("fetch", fetchMock);

        const response = await fetchWithRetry(URL_UNDER_TEST, { maxRetries: 0 });
        expect(response.status).toBe(499);
        const body = await response.json();
        expect(body.retryable).toBe(true);
    });
});
