import { describe, expect, it } from "vitest";
import { cn, formatDateToChartAxis, getPacificHour } from "./utils";

describe("getPacificHour", () => {
    it("handles standard time (PST, UTC-8)", () => {
        expect(getPacificHour(new Date("2026-01-15T20:00:00Z"))).toBe(12);
        expect(getPacificHour(new Date("2026-01-15T16:00:00Z"))).toBe(8);
    });

    it("handles daylight time (PDT, UTC-7)", () => {
        expect(getPacificHour(new Date("2026-07-15T20:00:00Z"))).toBe(13);
        expect(getPacificHour(new Date("2026-07-15T15:00:00Z"))).toBe(8);
    });

    it("normalizes midnight to 0, never 24", () => {
        // Midnight PDT (07:00Z) and midnight PST (08:00Z in winter).
        expect(getPacificHour(new Date("2026-07-15T07:00:00Z"))).toBe(0);
        expect(getPacificHour(new Date("2026-01-15T08:00:00Z"))).toBe(0);
    });

    it("handles the spring-forward transition (2026-03-08)", () => {
        // 1:30 AM PST just before the jump…
        expect(getPacificHour(new Date("2026-03-08T09:30:00Z"))).toBe(1);
        // …then 2 AM doesn't exist: 10:30Z is already 3:30 AM PDT.
        expect(getPacificHour(new Date("2026-03-08T10:30:00Z"))).toBe(3);
    });

    it("handles the fall-back transition (2026-11-01)", () => {
        // The 1 AM hour happens twice: once in PDT, once in PST.
        expect(getPacificHour(new Date("2026-11-01T08:30:00Z"))).toBe(1); // 1:30 AM PDT
        expect(getPacificHour(new Date("2026-11-01T09:30:00Z"))).toBe(1); // 1:30 AM PST
        expect(getPacificHour(new Date("2026-11-01T10:00:00Z"))).toBe(2);
    });

    it("is independent of the runtime's local timezone", () => {
        // 8 AM Pacific boundary used by trend-calculator's park-hours filter.
        expect(getPacificHour(new Date("2026-07-15T14:59:00Z"))).toBe(7);
        expect(getPacificHour(new Date("2026-07-15T15:00:00Z"))).toBe(8);
    });
});

describe("formatDateToChartAxis", () => {
    it("formats in Pacific time with minutes and AM/PM", () => {
        // 17:00Z in July = 10:00 AM PDT. ICU may use a narrow no-break space
        // before AM/PM, so match loosely.
        const s = formatDateToChartAxis(new Date("2026-07-15T17:00:00Z"));
        expect(s).toMatch(/^10:00\s?AM$/);
        const t = formatDateToChartAxis(new Date("2026-07-16T03:05:00Z"));
        expect(t).toMatch(/^8:05\s?PM$/);
    });
});

describe("cn", () => {
    it("merges conditional classes and resolves tailwind conflicts", () => {
        expect(cn("p-2", false && "hidden", "p-4")).toBe("p-4");
        expect(cn("text-sm", undefined, "font-bold")).toBe("text-sm font-bold");
    });
});
