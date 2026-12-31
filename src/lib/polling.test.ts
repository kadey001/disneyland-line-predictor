import { describe, expect, it } from "vitest";
import { POLL_INTERVAL_MS, nextPollDelay } from "./polling";

describe("nextPollDelay", () => {
    it("polls at the normal interval while healthy, with ±10 % jitter", () => {
        expect(nextPollDelay(0, 0, 0.5)).toBe(POLL_INTERVAL_MS);
        expect(nextPollDelay(0, 0, 0)).toBe(54_000);
        expect(nextPollDelay(0, 0, 1)).toBe(66_000);
    });

    it("retries soon after a first failure, then backs off to a ceiling", () => {
        expect([1, 2, 3, 4, 5, 6, 60].map((n) => nextPollDelay(n, 0, 0.5) / 1000)).toEqual([15, 30, 60, 120, 240, 300, 300]);
    });

    it("never comes back before Retry-After", () => {
        expect(nextPollDelay(1, 45_000, 0.5)).toBe(45_000);
    });
});
