import { describe, expect, it } from "vitest";
import {
    formatAgo,
    formatMinuteOfDay,
    formatParkTime,
    formatParkTimeRounded,
    pacificDayPart,
    pacificDayStart,
    pacificParts,
    parkDayOf,
} from "./pacific-time";

// 2026-07-15 is a Wednesday; PDT is UTC-7.
const WED_10AM = new Date("2026-07-15T17:00:00Z");

describe("pacificParts", () => {
    it("reports the park's wall clock regardless of the host timezone", () => {
        expect(pacificParts(WED_10AM)).toEqual({ dayKey: "2026-07-15", weekday: 3, minuteOfDay: 600 });
    });

    it("uses the Pacific date across the UTC midnight boundary", () => {
        // 06:30 UTC on the 16th is still 11:30 PM on the 15th in the park.
        expect(pacificParts(new Date("2026-07-16T06:30:00Z"))).toEqual({ dayKey: "2026-07-15", weekday: 3, minuteOfDay: 23 * 60 + 30 });
    });

    it("reports midnight as minute 0, not 24:00", () => {
        expect(pacificParts(new Date("2026-07-15T07:00:00Z")).minuteOfDay).toBe(0);
    });

    it("follows standard time in winter (UTC-8)", () => {
        expect(pacificParts(new Date("2026-01-15T18:00:00Z")).minuteOfDay).toBe(600);
    });
});

describe("pacificDayPart", () => {
    it("names the part of the park day", () => {
        const at = (hourUtc: string) => pacificDayPart(new Date(`2026-07-15T${hourUtc}:00:00Z`));
        expect(at("15")).toBe("morning"); // 8 AM
        expect(at("20")).toBe("afternoon"); // 1 PM
        expect(pacificDayPart(new Date("2026-07-16T01:00:00Z"))).toBe("evening"); // 6 PM
        expect(pacificDayPart(new Date("2026-07-16T05:00:00Z"))).toBe("night"); // 10 PM
        expect(at("09")).toBe("night"); // 2 AM
    });
});

describe("formatting", () => {
    it("formats park time and rounds estimates", () => {
        expect(formatParkTime(WED_10AM)).toBe("10:00 AM");
        expect(formatParkTimeRounded(new Date("2026-07-15T19:33:00Z"))).toBe("12:30 PM");
        expect(formatParkTimeRounded(new Date("2026-07-15T19:38:00Z"))).toBe("12:45 PM");
    });

    it("formats a minute of the day", () => {
        expect(formatMinuteOfDay(0)).toBe("12 AM");
        expect(formatMinuteOfDay(8 * 60)).toBe("8 AM");
        expect(formatMinuteOfDay(12 * 60 + 15)).toBe("12:15 PM");
        expect(formatMinuteOfDay(23 * 60 + 30)).toBe("11:30 PM");
        expect(formatMinuteOfDay(24 * 60)).toBe("12 AM");
    });

    it("describes how long ago something was", () => {
        const now = new Date("2026-07-15T17:00:00Z");
        const ago = (min: number) => formatAgo(new Date(now.getTime() - min * 60000), now);
        expect(ago(0)).toBe("just now");
        expect(ago(4)).toBe("4 min ago");
        expect(ago(125)).toBe("2 hr ago");
        expect(ago(60 * 50)).toBe("2 days ago");
        expect(formatAgo(new Date(now.getTime() + 60000), now)).toBe("just now");
    });
});

describe("park day", () => {
    it("pacificDayStart is that day's Pacific midnight", () => {
        expect(new Date(pacificDayStart(WED_10AM)).toISOString()).toBe("2026-07-15T07:00:00.000Z");
    });

    it("starts at 4 AM, so the small hours belong to the previous day", () => {
        const midday = parkDayOf(WED_10AM);
        expect(new Date(midday.start).toISOString()).toBe("2026-07-15T11:00:00.000Z");
        expect(midday.weekday).toBe(3);

        // 12:30 AM Thursday is still Wednesday's park day.
        const afterMidnight = parkDayOf(new Date("2026-07-16T07:30:00Z"));
        expect(afterMidnight.start).toBe(midday.start);
        expect(afterMidnight.midnight).toBe(midday.midnight);
        expect(afterMidnight.weekday).toBe(3);

        // 4:00 AM Thursday starts Thursday's.
        expect(parkDayOf(new Date("2026-07-16T11:00:00Z")).weekday).toBe(4);
    });
});
