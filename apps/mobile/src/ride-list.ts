import type { WaitTimesResponse, RideHistoryEntry } from '@line-magic/shared';
import { getParkHue, getParkLabel } from './parks';
import { isOperating } from './wait-format';

// Flattened, render-ready view of a ride: atlas identity merged with live
// status/wait (incl. the crowdsourced measured wait) and recent history.
// Mirrors src/lib/ride-list.ts on the web.
export interface RideVM {
  id: string;
  name: string;
  parkName: string;
  parkLabel: string;
  hue: string;
  status: string;
  isOpen: boolean;
  waitTime: number | null;
  measuredWait: number | null;
  history: RideHistoryEntry[];
}

// Merges attractionAtlas (identity, grouped by park) with liveWaitTime (status +
// posted + measured wait) and groupedRidesHistory into a flat RideVM[].
export function buildRideList(data: WaitTimesResponse | null | undefined): RideVM[] {
  if (!data) return [];
  const liveById = new Map(data.liveWaitTime?.map((l) => [l.rideId, l]) ?? []);
  const history = data.groupedRidesHistory ?? {};

  const rides: RideVM[] = [];
  for (const park of data.attractionAtlas ?? []) {
    for (const ride of park.rides) {
      const live = liveById.get(ride.rideId);
      const status = live?.status ?? 'UNKNOWN';
      rides.push({
        id: ride.rideId,
        name: ride.rideName,
        parkName: park.parkName,
        parkLabel: getParkLabel(park.parkName),
        hue: getParkHue(park.parkName),
        status,
        isOpen: isOperating(status),
        // ?? (not ||) so a 0-minute walk-on stays 0 rather than becoming null.
        waitTime: live?.waitTime ?? null,
        measuredWait: live?.measuredWait ?? null,
        history: history[ride.rideId] ?? [],
      });
    }
  }
  return rides;
}

// Open rides first (busiest → quietest), then closed. Stable, deterministic.
export function sortRides(rides: RideVM[]): RideVM[] {
  return [...rides].sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    return (b.waitTime ?? -1) - (a.waitTime ?? -1);
  });
}

// Top-N shortest open waits, for the home "Shortest waits right now" card.
export function shortestPicks(rides: RideVM[], n = 3): RideVM[] {
  return rides
    .filter((r) => r.isOpen && r.waitTime !== null)
    .sort((a, b) => (a.waitTime as number) - (b.waitTime as number))
    .slice(0, n);
}

export interface ParkSummary {
  openCount: number;
  total: number;
  avgWait: number;
  busiest: string;
  busiestId: string | null;
}

export function summarize(rides: RideVM[]): ParkSummary {
  const openWithWait = rides.filter((r) => r.isOpen && r.waitTime !== null);
  const openCount = openWithWait.length;
  const avgWait = openCount
    ? Math.round(openWithWait.reduce((s, r) => s + (r.waitTime as number), 0) / openCount)
    : 0;
  const busiest = openWithWait.reduce<RideVM | null>(
    (max, r) => (!max || (r.waitTime as number) > (max.waitTime as number) ? r : max),
    null,
  );
  return {
    openCount,
    total: rides.length,
    avgWait,
    busiest: busiest?.name ?? '—',
    busiestId: busiest?.id ?? null,
  };
}
