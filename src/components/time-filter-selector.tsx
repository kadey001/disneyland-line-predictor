"use client";

export type TimeFilter = "full-day" | "last-4-hours" | "last-2-hours" | "last-hour";

export const TIME_FILTERS: { value: TimeFilter; label: string; title: string; hours: number | null }[] = [
    { value: "last-hour", label: "1 hr", title: "Last hour", hours: 1 },
    { value: "last-2-hours", label: "2 hr", title: "Last 2 hours", hours: 2 },
    { value: "last-4-hours", label: "4 hr", title: "Last 4 hours", hours: 4 },
    { value: "full-day", label: "Today", title: "Today so far", hours: null },
];

/** Also guards against ranges saved by an earlier version that offered more of them. */
export function isTimeFilter(value: unknown): value is TimeFilter {
    return TIME_FILTERS.some((o) => o.value === value);
}

interface TimeFilterSelectorProps {
    value: TimeFilter;
    onValueChange: (value: TimeFilter) => void;
}

export default function TimeFilterSelector({ value, onValueChange }: TimeFilterSelectorProps) {
    return (
        <div className="lm-seg-group ld-range" role="group" aria-label="Chart range">
            {TIME_FILTERS.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    className="lm-seg"
                    aria-pressed={value === option.value}
                    title={option.title}
                    onClick={() => onValueChange(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
