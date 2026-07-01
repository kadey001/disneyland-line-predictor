import type { RideHistoryEntry } from '@line-magic/shared';
import type { Theme } from './theme';
import { formatDateToChartAxis } from './utils';

// Wait-time presentation helpers, ported from the web app's src/lib/wait-format.ts.
// Color-returning helpers take the active Theme so they adapt to day/night.
// Thresholds match the web: <=20 open, <=45 moderate, >45 busy.

export function isOperating(status?: string | null): boolean {
  return status === 'OPERATING';
}

export function waitColor(v: number | null | undefined, theme: Theme): string {
  if (v == null) return theme.down;
  if (v <= 20) return theme.open;
  if (v <= 45) return theme.mod;
  return theme.busy;
}

export interface StatusMeta {
  isOpen: boolean;
  label: string;
  color: string;
  bg: string;
}

// Compact status pill metadata. Real data is effectively OPERATING vs not.
export function statusMeta(
  status: string | undefined | null,
  waitTime: number | null,
  theme: Theme,
): StatusMeta {
  const open = isOperating(status) && waitTime !== null && waitTime !== undefined;
  if (isOperating(status)) {
    return { isOpen: open, label: 'Open', color: theme.open, bg: 'rgba(39,168,119,0.15)' };
  }
  return { isOpen: false, label: 'Closed', color: theme.down, bg: 'rgba(128,148,179,0.18)' };
}

// Big number shown on a card: the wait, or an em-dash when unavailable.
export function waitLabel(status: string | undefined | null, waitTime: number | null): string {
  if (!isOperating(status) || waitTime === null || waitTime === undefined) return '—';
  return String(waitTime);
}

// Crowdsourced "actual" measured wait vs the posted sign. Surfaces the value of
// the /rollup + serving work: when enough real journeys exist, we show how the
// measured median compares to the posted number. Returns null when there is no
// measured data for the ride yet.
export interface MeasuredMeta {
  value: number; // measured P50 in minutes
  label: string; // short comparison phrase
  color: string;
}

export function measuredMeta(
  posted: number | null | undefined,
  measured: number | null | undefined,
  theme: Theme,
): MeasuredMeta | null {
  if (measured === null || measured === undefined) return null;
  if (posted === null || posted === undefined) {
    return { value: measured, label: 'crowd measured', color: theme.ink2 };
  }
  const diff = measured - posted;
  const absPct = posted > 0 ? Math.abs(diff) / posted : 0;
  // Within 5 minutes or 15% reads as "matches the sign".
  if (Math.abs(diff) <= 5 || absPct < 0.15) {
    return { value: measured, label: 'matches posted', color: theme.open };
  }
  if (diff < 0) {
    // Posted higher than reality — the sign is running long (good for guests).
    return { value: measured, label: `~${Math.abs(diff)}m shorter`, color: theme.open };
  }
  return { value: measured, label: `~${diff}m longer`, color: theme.busy };
}

// --- History-derived helpers (ported from the web), used on the ride cards ---

export interface RideStats {
  hasData: boolean;
  current: number;
  avg: number;
  peak: number;
  peakTime: string;
  best: number;
  bestTime: string;
}

// Stat-card figures (current / today's average / peak / best window) from
// history. Ported from the web app's rideStats.
export function rideStats(history: RideHistoryEntry[]): RideStats {
  const pts = (history ?? [])
    .filter((h) => h.waitTime !== null && h.waitTime !== undefined)
    .map((h) => ({ val: h.waitTime as number, time: h.snapshotTime }));
  if (pts.length < 1) {
    return { hasData: false, current: 0, avg: 0, peak: 0, peakTime: '', best: 0, bestTime: '' };
  }
  const vals = pts.map((p) => p.val);
  const current = vals[vals.length - 1];
  const avg = Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  let peak = pts[0];
  let best = pts[0];
  for (const p of pts) {
    if (p.val > peak.val) peak = p;
    if (p.val < best.val) best = p;
  }
  return {
    hasData: pts.length > 1,
    current,
    avg,
    peak: peak.val,
    peakTime: formatDateToChartAxis(new Date(peak.time)),
    best: best.val,
    bestTime: formatDateToChartAxis(new Date(best.time)),
  };
}

export interface TrendInfo {
  label: string;
  color: string;
  rot: number; // arrow rotation: 0 up, 180 down, 90 flat
}

// How the line is moving: latest vs ~30 min earlier, mirroring the web's ±6%.
export function trendInfo(history: RideHistoryEntry[], theme: Theme): TrendInfo | null {
  const pts = (history ?? []).filter((h) => h.waitTime !== null && h.waitTime !== undefined);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const lastT = new Date(last.snapshotTime).getTime();
  const target = lastT - 30 * 60 * 1000;
  let back = pts[0];
  for (const p of pts) {
    if (new Date(p.snapshotTime).getTime() <= target) back = p;
    else break;
  }
  const backVal = back.waitTime as number;
  const lastVal = last.waitTime as number;
  if (backVal <= 0) return { label: 'Holding steady', color: theme.ink3, rot: 90 };
  const pct = Math.round(((lastVal - backVal) / backVal) * 100);
  if (pct >= 6) return { label: `${pct}% busier`, color: theme.busy, rot: 0 };
  if (pct <= -6) return { label: `${Math.abs(pct)}% quieter`, color: theme.open, rot: 180 };
  return { label: 'Holding steady', color: theme.ink3, rot: 90 };
}

// Normalised sparkline path in a 120×34 viewBox from recent history (nulls → 0).
// Returns "" when there isn't enough data. Consumed by react-native-svg <Path>.
export function sparkPath(history: RideHistoryEntry[], count = 12): string {
  const recent = (history ?? []).slice(-count);
  if (recent.length < 2) return '';
  const pts = recent.map((h) => (h.waitTime == null ? 0 : h.waitTime));
  const W = 120,
    H = 34,
    p = 3,
    n = pts.length;
  const max = Math.max(10, ...pts);
  const x = (i: number) => p + (i / (n - 1)) * (W - 2 * p);
  const y = (v: number) => H - p - (v / max) * (H - 2 * p);
  let d = `M${x(0).toFixed(1)} ${y(pts[0]).toFixed(1)}`;
  for (let i = 1; i < n; i++) d += ` L${x(i).toFixed(1)} ${y(pts[i]).toFixed(1)}`;
  return d;
}

