/**
 * Park-local (Pacific) time helpers. Everything the UI says about "today",
 * "this afternoon" or "usual for 3 PM" is in the park's timezone, never the
 * viewer's or the server's.
 */

export const PARK_TIME_ZONE = "America/Los_Angeles";

const partsFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: PARK_TIME_ZONE,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
});

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface PacificParts {
    /** "YYYY-MM-DD" in Pacific time. */
    dayKey: string;
    /** 0 = Sunday … 6 = Saturday, in Pacific time. */
    weekday: number;
    /** Minutes since Pacific midnight (0–1439). */
    minuteOfDay: number;
}

export function pacificParts(date: Date): PacificParts {
    let year = "", month = "", day = "", weekday = "", hour = "0", minute = "0";
    for (const p of partsFormatter.formatToParts(date)) {
        if (p.type === "year") year = p.value;
        else if (p.type === "month") month = p.value;
        else if (p.type === "day") day = p.value;
        else if (p.type === "weekday") weekday = p.value;
        else if (p.type === "hour") hour = p.value;
        else if (p.type === "minute") minute = p.value;
    }
    // Some runtimes format midnight as "24" even with hourCycle h23.
    const h = Number(hour) % 24;
    return {
        dayKey: `${year}-${month}-${day}`,
        weekday: WEEKDAY_INDEX[weekday] ?? 0,
        minuteOfDay: h * 60 + Number(minute),
    };
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function weekdayName(weekday: number): string {
    return WEEKDAY_NAMES[weekday] ?? "";
}

export type DayPart = "morning" | "afternoon" | "evening" | "night";

/** Coarse part of the park day, used for time-aware headings. */
export function pacificDayPart(date: Date): DayPart {
    const { minuteOfDay } = pacificParts(date);
    const h = minuteOfDay / 60;
    if (h >= 5 && h < 12) return "morning";
    if (h >= 12 && h < 17) return "afternoon";
    if (h >= 17 && h < 21) return "evening";
    return "night";
}

const timeFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: PARK_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

/** "3:42 PM" in park time. */
export function formatParkTime(date: Date): string {
    return timeFormatter.format(date);
}

/** Park time rounded to the nearest `stepMin` — for estimates, where "12:33 PM" overstates the precision. */
export function formatParkTimeRounded(date: Date, stepMin = 15): string {
    const step = stepMin * 60000;
    return formatParkTime(new Date(Math.round(date.getTime() / step) * step));
}

/** "8 AM" / "8:30 PM" for a minute-of-day value, dropping ":00". */
export function formatMinuteOfDay(minuteOfDay: number): string {
    const m = ((Math.round(minuteOfDay) % 1440) + 1440) % 1440;
    const h24 = Math.floor(m / 60);
    const min = m % 60;
    const suffix = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return min === 0 ? `${h12} ${suffix}` : `${h12}:${String(min).padStart(2, "0")} ${suffix}`;
}

/** "just now", "4 min ago", "2 hr ago" — for data-freshness labels. */
export function formatAgo(from: Date, now: Date = new Date()): string {
    const mins = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hr ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * Epoch ms of the Pacific midnight that began `date`'s park day. (On the two
 * DST-change days this is off by an hour after the switch — fine for placing a
 * usual-day curve on a chart, not for arithmetic that needs to be exact.)
 */
export function pacificDayStart(date: Date): number {
    const { minuteOfDay } = pacificParts(date);
    const intoMinute = date.getTime() % 60000;
    return date.getTime() - minuteOfDay * 60000 - intoMinute;
}

/** The park day rolls over at 4 AM, not midnight: a 12:30 AM ride belongs to last night. */
const PARK_DAY_STARTS_AT_MIN = 4 * 60;

export interface ParkDay {
    /** Epoch ms of the Pacific midnight of the park day's calendar date. */
    midnight: number;
    /** Epoch ms the park day began (4 AM park time). */
    start: number;
    /** 0 = Sunday … 6 = Saturday, for the park day's calendar date. */
    weekday: number;
}

/** The park day `date` falls in. Before 4 AM that is still the previous calendar day. */
export function parkDayOf(date: Date): ParkDay {
    const { minuteOfDay } = pacificParts(date);
    let midnight = pacificDayStart(date);
    if (minuteOfDay < PARK_DAY_STARTS_AT_MIN) midnight -= 24 * 60 * 60000;
    const start = midnight + PARK_DAY_STARTS_AT_MIN * 60000;
    // Noon of that calendar date is safely inside it whatever DST did overnight.
    const weekday = pacificParts(new Date(midnight + 12 * 60 * 60000)).weekday;
    return { midnight, start, weekday };
}
