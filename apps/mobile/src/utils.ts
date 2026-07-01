// Time helpers ported from the web app's src/lib/utils.ts. All chart labels are
// rendered in Disneyland's local (Pacific) time regardless of device timezone.

export function formatDateToChartAxis(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    timeZone: 'America/Los_Angeles',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

const pacificHourFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  hour: 'numeric',
  hour12: false,
});

// Hour (0-23) of the given date in Pacific time, independent of the viewer's tz.
export function getPacificHour(date: Date): number {
  const hour = Number(pacificHourFormatter.format(date));
  // Some runtimes format midnight as "24" with hour12:false — normalize to 0.
  return hour === 24 ? 0 : hour;
}
