"use client";

export type TimeFilter = 'full-day' | 'last-8-hours' | 'last-4-hours' | 'last-2-hours' | 'last-hour' | 'last-30-mins'

export const TIME_FILTERS: { value: TimeFilter; label: string; hours: number | null }[] = [
    { value: 'last-30-mins', label: '30M', hours: 0.5 },
    { value: 'last-hour', label: '1H', hours: 1 },
    { value: 'last-2-hours', label: '2H', hours: 2 },
    { value: 'last-4-hours', label: '4H', hours: 4 },
    { value: 'last-8-hours', label: '8H', hours: 8 },
    { value: 'full-day', label: 'Today', hours: null },
];

export function isTimeFilter(value: unknown): value is TimeFilter {
    return TIME_FILTERS.some((o) => o.value === value);
}

interface TimeFilterSelectorProps {
    value: TimeFilter;
    onValueChange: (value: TimeFilter) => void;
}

export default function TimeFilterSelector({ value, onValueChange }: TimeFilterSelectorProps) {
    return (
        <div className="lm-seg-group" role="group" aria-label="Chart range">
            {TIME_FILTERS.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    className="lm-seg"
                    aria-pressed={value === option.value}
                    onClick={() => onValueChange(option.value)}
                    style={{ minHeight: 38 }}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
