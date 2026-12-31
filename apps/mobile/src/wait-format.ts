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
  // A posted 0 has no meaningful percentage — Infinity keeps the %-branch
  // from auto-passing, so a real line behind a walk-on sign reads "longer".
  const absPct = posted > 0 ? Math.abs(diff) / posted : Infinity;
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

function numericValues(history: RideHistoryEntry[]): { val: number; time: string }[] {
  return (history ?? [])
    .filter((h) => h.waitTime !== null && h.waitTime !== undefined)
    .filter((h) => h.status === undefined || isOperating(h.status))
    .map((h) => ({ val: h.waitTime as number, time: h.snapshotTime }));
}

const pacificDayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// "YYYY-MM-DD" of d in Pacific time; built from parts so locale order can't matter.
function pacificDayKey(d: Date): string {
  const parts = pacificDayFormatter.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// The samples from the current Disneyland (Pacific) calendar day, oldest→newest.
// The "today" stat cards are computed from this rather than from the chart's
// range filter, so "Peak today" means today. Ported from the web.
export function pacificDayHistory(history: RideHistoryEntry[], now: Date = new Date()): RideHistoryEntry[] {
  const today = pacificDayKey(now);
  return (history ?? [])
    .filter((h) => {
      const t = new Date(h.snapshotTime);
      return !isNaN(t.getTime()) && pacificDayKey(t) === today;
    })
    .sort((a, b) => new Date(a.snapshotTime).getTime() - new Date(b.snapshotTime).getTime());
}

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
// ±width of the window used to score the "best window", in ms.
const BEST_WINDOW_HALF_MS = 15 * 60 * 1000;

// The quietest sustained stretch, not the single lowest reading. Each sample is
// scored by the mean wait across the ~30-min window centred on it, so a lone
// glitchy value (e.g. a stray 0 as a ride drops in/out of the feed) can't win on
// its own — a low reading only becomes the "best window" when its neighbours
// agree. One-sample windows are a last resort when the data is too sparse.
function bestWindow(
  pts: { val: number; time: string }[],
): { val: number; time: string } | null {
  if (pts.length === 0) return null;
  const times = pts.map((p) => new Date(p.time).getTime());
  let best: { score: number; time: string } | null = null;
  let bestSparse: { score: number; time: string } | null = null;
  for (let i = 0; i < pts.length; i++) {
    let sum = 0;
    let n = 0;
    for (let j = 0; j < pts.length; j++) {
      if (Math.abs(times[j] - times[i]) <= BEST_WINDOW_HALF_MS) {
        sum += pts[j].val;
        n++;
      }
    }
    const score = sum / n;
    const cand = { score, time: pts[i].time };
    if (n >= 2 && (best === null || score < best.score)) best = cand;
    if (bestSparse === null || pts[i].val < bestSparse.score) {
      bestSparse = { score: pts[i].val, time: pts[i].time };
    }
  }
  const chosen = best ?? bestSparse!;
  return { val: Math.round(chosen.score), time: chosen.time };
}

export function rideStats(history: RideHistoryEntry[]): RideStats {
  const pts = numericValues(history);
  if (pts.length < 1) {
    return { hasData: false, current: 0, avg: 0, peak: 0, peakTime: '', best: 0, bestTime: '' };
  }
  const vals = pts.map((p) => p.val);
  const current = vals[vals.length - 1];
  const avg = Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
  let peak = pts[0];
  for (const p of pts) {
    if (p.val > peak.val) peak = p;
  }
  const best = bestWindow(pts)!;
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
  const pts = numericValues(history);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const lastT = new Date(last.time).getTime();
  
  // Find the entry closest to 30 minutes before the latest snapshot.
  const target = lastT - 30 * 60 * 1000;
  let back = pts[0];
  let minDiff = Math.abs(new Date(back.time).getTime() - target);
  for (const p of pts) {
    const diff = Math.abs(new Date(p.time).getTime() - target);
    if (diff < minDiff) {
      minDiff = diff;
      back = p;
    }
  }
  
  // Ensure the closest point is within the [15, 45] minutes window
  const backT = new Date(back.time).getTime();
  if (Math.abs(backT - target) > 15 * 60 * 1000) {
    return { label: 'Holding steady', color: theme.ink3, rot: 90 };
  }
  
  const backVal = back.val;
  const lastVal = last.val;
  if (backVal <= 0) return { label: 'Holding steady', color: theme.ink3, rot: 90 };
  const pct = Math.round(((lastVal - backVal) / backVal) * 100);
  if (pct >= 6) return { label: `${pct}% busier`, color: theme.busy, rot: 0 };
  if (pct <= -6) return { label: `${Math.abs(pct)}% quieter`, color: theme.open, rot: 180 };
  return { label: 'Holding steady', color: theme.ink3, rot: 90 };
}

// Normalised sparkline path in a 120×34 viewBox from recent history.
// Returns "" when there isn't enough data. Consumed by react-native-svg <Path>.
export function sparkPath(history: RideHistoryEntry[], count = 12): string {
  const ptsAll = numericValues(history);
  if (ptsAll.length < 2) return '';
  const last = ptsAll[ptsAll.length - 1];
  const cutoff = new Date(last.time).getTime() - 30 * 60 * 1000;
  const recent = ptsAll.filter((p) => new Date(p.time).getTime() >= cutoff);
  if (recent.length < 2) return '';
  const pts = recent.map((p) => p.val);
  const W = 120,
    H = 34,
    p = 3,
    n = pts.length;
  const max = Math.max(10, ...pts);
  const min = Math.min(...pts);
  let yMin = 0;
  if (max > min) {
    const minVal = min > 0 ? min - Math.max(5, (max - min) * 0.1) : 0;
    yMin = Math.max(0, minVal);
  }
  const range = max - yMin || 1;
  const x = (i: number) => p + (i / (n - 1)) * (W - 2 * p);
  const y = (v: number) => H - p - ((v - yMin) / range) * (H - 2 * p);
  let d = `M${x(0).toFixed(1)} ${y(pts[0]).toFixed(1)}`;
  for (let i = 1; i < n; i++) d += ` L${x(i).toFixed(1)} ${y(pts[i]).toFixed(1)}`;
  return d;
}

